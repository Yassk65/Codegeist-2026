import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  EmptyState,
  Heading,
  Icon,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke, rovo, showFlag } from '@forge/bridge';
import {
  ConfluenceSpaceOption,
  InvestigationResult,
  RankedMissingEvidence,
  SeedDemoResult,
  VerificationTaskRef,
} from '../types/graph';
import { ScopeSummary } from './components/ScopeSummary';
import { EvidenceRankList } from './components/EvidenceRankList';
import { LineageTable } from './components/LineageTable';
import { WhatIfSimulator } from './components/WhatIfSimulator';

interface IssueInvestigationPayload {
  configured: boolean;
  issueKey: string;
  siteBaseUrl?: string;
  investigation?: InvestigationResult;
  activeIncidentKey?: string;
  spaces?: ConfluenceSpaceOption[];
}

interface SelectOption {
  label: string;
  value: string;
}

const headerBarStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
});

const emptyWrapperStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.250',
});

const IssuePanelApp: React.FC = () => {
  const productContext = useProductContext();
  const issueKey =
    (productContext?.extension as { issue?: { key?: string } } | undefined)?.issue?.key ?? '';

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [creatingForId, setCreatingForId] = useState<string | null>(null);
  const [rovoAvailable, setRovoAvailable] = useState(false);

  const [investigation, setInvestigation] = useState<InvestigationResult | null>(null);
  const [availableSpaces, setAvailableSpaces] = useState<ConfluenceSpaceOption[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>('');
  const [activeIncidentKey, setActiveIncidentKey] = useState<string | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const loadInvestigation = useCallback(
    async (isManualRefresh = false) => {
      if (!issueKey) {
        return;
      }
      if (isManualRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setErrorMessage(null);

      try {
        const res = (await invoke<IssueInvestigationPayload>('getInvestigation', {
          issueKey,
          strictIssueMatch: true,
        })) as IssueInvestigationPayload;

        if (res.configured && res.investigation) {
          setInvestigation(res.investigation);
          if (isManualRefresh) {
            showFlag({
              id: `lotlens-refresh-${Date.now()}`,
              title: 'Graphe réanalysé en direct',
              description: `${res.investigation.metrics.completeRecordsCount}/${res.investigation.metrics.totalRecordsCount} registres Confluence complets · ${res.investigation.metrics.uncertainBottles.toLocaleString('fr-FR')} btl incertaines.`,
              type: 'success',
              isAutoDismiss: true,
            });
          }
        } else {
          setInvestigation(null);
          setActiveIncidentKey(res.activeIncidentKey);
          const spaces = res.spaces ?? [];
          setAvailableSpaces(spaces);
          if (spaces.length > 0) {
            setSelectedSpaceId((prev) => prev || spaces[0].id);
          }
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [issueKey]
  );

  useEffect(() => {
    if (issueKey) {
      void loadInvestigation(false);
    }
  }, [issueKey, loadInvestigation]);

  useEffect(() => {
    rovo
      .isEnabled()
      .then((enabled) => setRovoAvailable(Boolean(enabled)))
      .catch(() => setRovoAvailable(false));
  }, []);

  const handleSeedOnThisIssue = async () => {
    if (!issueKey) {
      return;
    }
    setIsSeeding(true);
    setErrorMessage(null);
    setStatusNotice(null);

    try {
      const res = (await invoke<{ seed: SeedDemoResult; investigation: InvestigationResult }>(
        'seedDemoScenario',
        {
          existingIssueKey: issueKey,
          spaceId: selectedSpaceId || undefined,
        }
      )) as { seed: SeedDemoResult; investigation: InvestigationResult };
      setInvestigation(res.investigation);
      setStatusNotice(
        `Scénario FasoMangue Bobo-Dioulasso initialisé : 4 vraies pages Confluence créées dans l’espace « ${res.seed.confluenceSpaceName} » (2 complètes, 2 avec [MANQUANT]).`
      );
      showFlag({
        id: `lotlens-seed-${Date.now()}`,
        title: 'Scénario démo initialisé',
        description: `4 registres Confluence créés pour ${res.seed.incidentIssueKey}.`,
        type: 'success',
        isAutoDismiss: true,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSeeding(false);
    }
  };

  const handleRequestProof = async (evidence: RankedMissingEvidence) => {
    if (!investigation) {
      return;
    }
    setCreatingForId(evidence.evidenceId);
    setErrorMessage(null);

    try {
      const res = (await invoke<{ alreadyExists: boolean; task: VerificationTaskRef }>(
        'createVerificationTask',
        {
          issueKey: investigation.incidentIssueKey,
          evidenceId: evidence.evidenceId,
          assigneeAccountId: evidence.owner?.accountId,
        }
      )) as { alreadyExists: boolean; task: VerificationTaskRef };

      setStatusNotice(
        res.alreadyExists
          ? `Le ticket de vérification ${res.task.issueKey} existe déjà pour ${evidence.nodeCode}.`
          : `Ticket Jira de vérification ${res.task.issueKey} créé et assigné à ${res.task.assigneeName} avec le lien vers la page Confluence incomplète.`
      );
      showFlag({
        id: `lotlens-task-${Date.now()}`,
        title: res.alreadyExists ? 'Ticket déjà existant' : `Ticket ${res.task.issueKey} créé`,
        description: `Assigné à ${res.task.assigneeName} pour vérifier ${evidence.nodeCode}.`,
        type: 'success',
        isAutoDismiss: true,
      });

      await loadInvestigation(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingForId(null);
    }
  };

  const handleOpenRovo = async () => {
    if (!investigation) {
      return;
    }
    try {
      await rovo.open({
        type: 'forge',
        agentKey: 'lotlens-investigator-agent',
        agentName: 'LotLens Investigator',
        prompt: `Analyse l'incident qualité ${investigation.incidentIssueKey} (${investigation.factoryName}, lot ${investigation.defectiveLotCode}), explique la preuve #1 à chercher en priorité et qui la détient selon Teamwork Graph.`,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  if (isLoading) {
    return (
      <Box padding="space.300">
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" />
          <Stack space="space.050">
            <Text weight="semibold">Analyse LotLens en cours…</Text>
            <Text size="small" color="color.text.subtle">
              Lecture des registres Confluence v2, propagation sur le graphe et requête Teamwork Graph.
            </Text>
          </Stack>
        </Inline>
      </Box>
    );
  }

  if (!investigation) {
    const spaceOptions: SelectOption[] = availableSpaces.map((s) => ({
      label: `${s.name} (${s.key})`,
      value: s.id,
    }));

    return (
      <Stack space="space.200">
        {errorMessage && (
          <SectionMessage appearance="error" title="Erreur lors du chargement">
            <Text>{errorMessage}</Text>
          </SectionMessage>
        )}

        <Box xcss={emptyWrapperStyle}>
          <Stack space="space.200">
            <EmptyState
              header="Initialisez LotLens sur cet incident qualité"
              description="Créez automatiquement les 4 registres de production réels dans Confluence (usine FasoMangue Bobo-Dioulasso — 12 000 bouteilles, lot bouchons défectueux B17, 2 preuves [MANQUANT] et palette mixte PAL-05) et lancez l’analyse VOI + Teamwork Graph."
              primaryAction={
                <LoadingButton
                  appearance="primary"
                  isLoading={isSeeding}
                  onClick={handleSeedOnThisIssue}
                >
                  Initialiser le scénario démo (Bobo-Dioulasso — Lot B17)
                </LoadingButton>
              }
            />

            {spaceOptions.length > 0 && (
              <Box xcss={xcss({ maxWidth: '380px' })}>
                <Stack space="space.050">
                  <Label labelFor="lotlens-panel-space">
                    Espace Confluence pour les 4 registres réels
                  </Label>
                  <Select
                    inputId="lotlens-panel-space"
                    options={spaceOptions}
                    value={spaceOptions.find((o) => o.value === selectedSpaceId)}
                    onChange={(opt: SelectOption | null) => {
                      if (opt?.value) {
                        setSelectedSpaceId(opt.value);
                      }
                    }}
                  />
                </Stack>
              </Box>
            )}

            {activeIncidentKey && activeIncidentKey !== issueKey && (
              <SectionMessage appearance="information" title="Une enquête LotLens existe déjà">
                <Text>
                  L’incident actif le plus récent est <Code>{activeIncidentKey}</Code>. Vous
                  pouvez aussi consulter le tableau de bord global LotLens dans la barre Jira.
                </Text>
              </SectionMessage>
            )}
          </Stack>
        </Box>
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      <Box xcss={headerBarStyle}>
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Icon glyph="data-flow" label="" size="small" color="color.icon.information" />
              <Heading size="small">{investigation.factoryName}</Heading>
              <Lozenge appearance="removed">Lot défectueux : {investigation.defectiveLotCode}</Lozenge>
            </Inline>
            <Text size="small" color="color.text.subtle">
              {investigation.productName} · Fournisseur : {investigation.supplierName}
              {investigation.confluenceSpaceName
                ? ` · Espace Confluence : ${investigation.confluenceSpaceName}`
                : ''}
            </Text>
          </Stack>

          <Inline space="space.100" alignBlock="center">
            {rovoAvailable && (
              <Button appearance="subtle" onClick={handleOpenRovo}>
                Ouvrir LotLens dans Rovo
              </Button>
            )}
            <LoadingButton
              appearance="primary"
              isLoading={isRefreshing}
              onClick={() => void loadInvestigation(true)}
            >
              Réanalyser
            </LoadingButton>
          </Inline>
        </Inline>
      </Box>

      {statusNotice && (
        <SectionMessage appearance="success" title="Action effectuée">
          <Text>{statusNotice}</Text>
        </SectionMessage>
      )}

      {errorMessage && (
        <SectionMessage appearance="error" title="Erreur">
          <Text>{errorMessage}</Text>
        </SectionMessage>
      )}

      {investigation.recordReadErrors.length > 0 && (
        <SectionMessage
          appearance="warning"
          title={`${investigation.recordReadErrors.length} registre(s) Confluence en erreur de lecture`}
        >
          <Stack space="space.050">
            {investigation.recordReadErrors.map((re) => (
              <Text key={re.nodeId} size="small">
                • <Code>{re.nodeId}</Code> : {re.message}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <ScopeSummary investigation={investigation} />

      <Tabs id="lotlens-issue-panel-tabs">
        <TabList>
          <Tab>
            Preuves manquantes ({investigation.rankedEvidence.length})
          </Tab>
          <Tab>
            Lots & Palettes ({investigation.palletEvaluations.length})
          </Tab>
          <Tab>Simulateur What-If</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <EvidenceRankList
              rankedEvidence={investigation.rankedEvidence}
              creatingForId={creatingForId}
              onRequestProof={handleRequestProof}
            />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <LineageTable
              palletEvaluations={investigation.palletEvaluations}
              runEvaluations={investigation.runEvaluations}
            />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <WhatIfSimulator investigation={investigation} />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanelApp />
  </React.StrictMode>
);
