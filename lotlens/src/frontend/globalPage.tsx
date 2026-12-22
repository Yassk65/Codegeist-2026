import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  DynamicTable,
  EmptyState,
  Heading,
  Icon,
  Inline,
  Label,
  Link,
  LinkButton,
  List,
  ListItem,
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
  xcss,
} from '@forge/react';
import { invoke, rovo, showFlag } from '@forge/bridge';
import {
  ConfluenceSpaceOption,
  IncidentSummaryItem,
  InvestigationResult,
  JiraProjectOption,
  RankedMissingEvidence,
  SeedDemoResult,
  VerificationTaskRef,
} from '../types/graph';
import { ScopeSummary } from './components/ScopeSummary';
import { EvidenceRankList } from './components/EvidenceRankList';
import { LineageTable } from './components/LineageTable';
import { WhatIfSimulator } from './components/WhatIfSimulator';

interface BootstrapResponse {
  projects: JiraProjectOption[];
  spaces: ConfluenceSpaceOption[];
  currentUserName?: string;
  siteBaseUrl?: string;
  activeIssueKey?: string;
  incidents: IncidentSummaryItem[];
  warnings: string[];
}

interface GetInvestigationResponse {
  configured: boolean;
  issueKey: string;
  siteBaseUrl?: string;
  investigation?: InvestigationResult;
}

interface SelectOption {
  label: string;
  value: string;
}

const pageShellStyle = xcss({
  padding: 'space.300',
  maxWidth: '1240px',
});

const heroCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.250',
});

const seederBoxStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
});

const tableOuterStyle = xcss({
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.150',
});

const GlobalPageApp: React.FC = () => {
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [isLoadingInvestigation, setIsLoadingInvestigation] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [creatingForId, setCreatingForId] = useState<string | null>(null);
  const [rovoAvailable, setRovoAvailable] = useState(false);

  const [projects, setProjects] = useState<JiraProjectOption[]>([]);
  const [spaces, setSpaces] = useState<ConfluenceSpaceOption[]>([]);
  const [incidents, setIncidents] = useState<IncidentSummaryItem[]>([]);
  const [siteBaseUrl, setSiteBaseUrl] = useState<string | undefined>(undefined);
  const [bootstrapWarnings, setBootstrapWarnings] = useState<string[]>([]);

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>('');
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>('');
  const [selectedIssueKey, setSelectedIssueKey] = useState<string>('');
  const [investigation, setInvestigation] = useState<InvestigationResult | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<number>(0);

  const fetchInvestigationByKey = useCallback(async (issueKey: string, announce = false) => {
    if (!issueKey) {
      setInvestigation(null);
      return;
    }
    setIsLoadingInvestigation(true);
    setErrorMessage(null);
    try {
      const res = (await invoke<GetInvestigationResponse>('getInvestigation', {
        issueKey,
        strictIssueMatch: true,
      })) as GetInvestigationResponse;
      if (res.configured && res.investigation) {
        setInvestigation(res.investigation);
        setSelectedIssueKey(res.investigation.incidentIssueKey);
        if (announce) {
          showFlag({
            id: `lotlens-global-refresh-${Date.now()}`,
            title: `Incident ${res.investigation.incidentIssueKey} réanalysé`,
            description: `${res.investigation.metrics.completeRecordsCount}/${res.investigation.metrics.totalRecordsCount} registres Confluence complets.`,
            type: 'success',
            isAutoDismiss: true,
          });
        }
      } else {
        setInvestigation(null);
      }
      const latestList = (await invoke<{ activeIssueKey?: string; incidents: IncidentSummaryItem[] }>(
        'listIncidents'
      )) as { activeIssueKey?: string; incidents: IncidentSummaryItem[] };
      setIncidents(latestList.incidents);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingInvestigation(false);
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    setIsBootstrapping(true);
    setErrorMessage(null);
    try {
      const boot = (await invoke<BootstrapResponse>('getBootstrapOptions')) as BootstrapResponse;
      setProjects(boot.projects);
      setSpaces(boot.spaces);
      setIncidents(boot.incidents);
      setSiteBaseUrl(boot.siteBaseUrl);
      setBootstrapWarnings(boot.warnings);

      if (boot.projects.length > 0) {
        setSelectedProjectKey((prev) => prev || boot.projects[0].key);
      }
      if (boot.spaces.length > 0) {
        setSelectedSpaceId((prev) => prev || boot.spaces[0].id);
      }

      const targetKey = boot.activeIssueKey ?? boot.incidents[0]?.incidentIssueKey;
      if (targetKey) {
        setSelectedIssueKey(targetKey);
        await fetchInvestigationByKey(targetKey, false);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsBootstrapping(false);
    }
  }, [fetchInvestigationByKey]);

  useEffect(() => {
    void loadBootstrap();
    rovo
      .isEnabled()
      .then((enabled) => setRovoAvailable(Boolean(enabled)))
      .catch(() => setRovoAvailable(false));
  }, [loadBootstrap]);

  const handleSeedDemo = async () => {
    setIsSeeding(true);
    setErrorMessage(null);
    setStatusNotice(null);

    try {
      const res = (await invoke<{ seed: SeedDemoResult; investigation: InvestigationResult }>(
        'seedDemoScenario',
        {
          projectKey: selectedProjectKey || undefined,
          spaceId: selectedSpaceId || undefined,
        }
      )) as { seed: SeedDemoResult; investigation: InvestigationResult };

      setInvestigation(res.investigation);
      setSelectedIssueKey(res.seed.incidentIssueKey);
      setActiveTab(0);
      setStatusNotice(
        `Scénario FasoMangue Bobo-Dioulasso créé : ticket Jira ${res.seed.incidentIssueKey} + 4 vraies pages Confluence dans « ${res.seed.confluenceSpaceName} ».`
      );
      showFlag({
        id: `lotlens-global-seed-${Date.now()}`,
        title: `Scénario démo prêt (${res.seed.incidentIssueKey})`,
        description: `4 registres Confluence créés (2 complets, 2 avec [MANQUANT]).`,
        type: 'success',
        isAutoDismiss: true,
      });

      const latestList = (await invoke<{ activeIssueKey?: string; incidents: IncidentSummaryItem[] }>(
        'listIncidents'
      )) as { activeIssueKey?: string; incidents: IncidentSummaryItem[] };
      setIncidents(latestList.incidents);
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
          ? `Le ticket ${res.task.issueKey} existe déjà pour ${evidence.nodeCode}.`
          : `Ticket Jira de vérification ${res.task.issueKey} créé et assigné à ${res.task.assigneeName}.`
      );
      await fetchInvestigationByKey(investigation.incidentIssueKey, false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingForId(null);
    }
  };

  const handleOpenRovo = async () => {
    const prompt = investigation
      ? `Analyse l'incident ${investigation.incidentIssueKey} (${investigation.factoryName}, lot ${investigation.defectiveLotCode}), explique quelle preuve chercher en #1 et qui la détient via Teamwork Graph.`
      : 'Analyse l’incident LotLens actif et classe les preuves manquantes par score VOI.';
    try {
      await rovo.open({
        type: 'forge',
        agentKey: 'lotlens-investigator-agent',
        agentName: 'LotLens Investigator',
        prompt,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const projectOptions: SelectOption[] = projects.map((p) => ({
    label: `${p.name} (${p.key})`,
    value: p.key,
  }));

  const spaceOptions: SelectOption[] = spaces.map((s) => ({
    label: `${s.name} (${s.key})`,
    value: s.id,
  }));

  const incidentHead = {
    cells: [
      { key: 'key', content: 'Incident Jira', isSortable: true },
      { key: 'factory', content: 'Usine & Produit' },
      { key: 'lot', content: 'Lot suspect' },
      { key: 'scope', content: 'Répartition bouteilles' },
      { key: 'missing', content: 'Preuves manquantes' },
      { key: 'actions', content: 'Actions' },
    ],
  };

  const incidentRows = incidents.map((inc) => {
    const jiraUrl = siteBaseUrl
      ? `${siteBaseUrl}/browse/${inc.incidentIssueKey}`
      : `/browse/${inc.incidentIssueKey}`;
    return {
      key: inc.incidentIssueKey,
      cells: [
        {
          key: inc.incidentIssueKey,
          content: (
            <Stack space="space.050">
              <Inline space="space.075" alignBlock="center">
                <Code>{inc.incidentIssueKey}</Code>
                {inc.incidentIssueKey === selectedIssueKey && (
                  <Lozenge appearance="inprogress">Actif</Lozenge>
                )}
              </Inline>
              <Text size="small" color="color.text.subtle">
                {inc.incidentTitle}
              </Text>
            </Stack>
          ),
        },
        {
          key: inc.factoryName,
          content: (
            <Stack space="space.050">
              <Text weight="semibold">{inc.factoryName}</Text>
              <Text size="small" color="color.text.subtle">
                {inc.productName}
              </Text>
            </Stack>
          ),
        },
        {
          key: inc.defectiveLotCode,
          content: <Lozenge appearance="removed">{inc.defectiveLotCode}</Lozenge>,
        },
        {
          key: inc.totalBottles,
          content: (
            <Stack space="space.050">
              <Text size="small">
                Total : {inc.totalBottles.toLocaleString('fr-FR')} btl
              </Text>
              {typeof inc.uncertainBottles === 'number' && (
                <Text size="small" color="color.text.subtle">
                  Confirmées : {(inc.confirmedBottles ?? 0).toLocaleString('fr-FR')} · Incertaines :{' '}
                  {inc.uncertainBottles.toLocaleString('fr-FR')} · Écartées :{' '}
                  {(inc.clearedBottles ?? 0).toLocaleString('fr-FR')}
                </Text>
              )}
            </Stack>
          ),
        },
        {
          key: inc.missingEvidenceCount ?? 0,
          content:
            typeof inc.missingEvidenceCount === 'number' ? (
              <Badge appearance={inc.missingEvidenceCount > 0 ? 'important' : 'added'}>
                {inc.missingEvidenceCount}
              </Badge>
            ) : (
              <Text size="small" color="color.text.subtlest">
                —
              </Text>
            ),
        },
        {
          key: 'actions',
          content: (
            <Inline space="space.100">
              <Button
                appearance="subtle"
                spacing="compact"
                onClick={() => {
                  setActiveTab(0);
                  void fetchInvestigationByKey(inc.incidentIssueKey, false);
                }}
              >
                Inspecter
              </Button>
              <LinkButton appearance="subtle" spacing="compact" href={jiraUrl} target="_blank">
                Ouvrir Jira
              </LinkButton>
            </Inline>
          ),
        },
      ],
    };
  });

  if (isBootstrapping) {
    return (
      <Box xcss={pageShellStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="large" />
          <Stack space="space.050">
            <Heading size="small">Chargement de LotLens…</Heading>
            <Text color="color.text.subtle">
              Connexion aux projets Jira, espaces Confluence et enquêtes enregistrées dans Forge Storage.
            </Text>
          </Stack>
        </Inline>
      </Box>
    );
  }

  return (
    <Box xcss={pageShellStyle}>
      <Stack space="space.300">
        <Box xcss={heroCardStyle}>
          <Stack space="space.200">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Icon glyph="data-flow" label="" size="medium" color="color.icon.information" />
                  <Heading size="large">LotLens — Find the missing proof</Heading>
                  <Lozenge appearance="new">Codegeist 2026</Lozenge>
                </Inline>
                <Text color="color.text.subtle">
                  Traçabilité agroalimentaire & industrielle sur graphe DAG : identifie la preuve
                  manquante à plus forte Valeur de l’Information (VOI), trouve son détenteur via
                  Atlassian Teamwork Graph et orchestre sa vérification dans Jira.
                </Text>
              </Stack>

              <Inline space="space.100">
                {rovoAvailable && (
                  <Button appearance="subtle" onClick={handleOpenRovo}>
                    Ouvrir LotLens dans Rovo
                  </Button>
                )}
                {investigation && (
                  <LoadingButton
                    appearance="default"
                    isLoading={isLoadingInvestigation}
                    onClick={() => void fetchInvestigationByKey(investigation.incidentIssueKey, true)}
                  >
                    Réanalyser en direct
                  </LoadingButton>
                )}
              </Inline>
            </Inline>

            <Box xcss={seederBoxStyle}>
              <Stack space="space.150">
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Stack space="space.050">
                    <Text weight="semibold">
                      Initialisation 1-clic — Scénario FasoMangue Bobo-Dioulasso (Lot B17)
                    </Text>
                    <Text size="small" color="color.text.subtle">
                      Crée un vrai ticket d’incident Jira + 4 vraies pages Confluence de registres
                      (2 complètes, 2 avec [MANQUANT], 12 000 bouteilles, palette mixte PAL-05) et
                      enregistre la topologie dans Forge Storage.
                    </Text>
                  </Stack>
                </Inline>

                <Inline space="space.200" shouldWrap alignBlock="end">
                  <Box xcss={xcss({ minWidth: '220px', flexGrow: 1 })}>
                    <Stack space="space.050">
                      <Label labelFor="lotlens-global-project">Projet Jira cible</Label>
                      <Select
                        inputId="lotlens-global-project"
                        options={projectOptions}
                        value={projectOptions.find((o) => o.value === selectedProjectKey)}
                        placeholder="Choisir un projet Jira"
                        onChange={(opt: SelectOption | null) => {
                          if (opt?.value) {
                            setSelectedProjectKey(opt.value);
                          }
                        }}
                      />
                    </Stack>
                  </Box>

                  <Box xcss={xcss({ minWidth: '220px', flexGrow: 1 })}>
                    <Stack space="space.050">
                      <Label labelFor="lotlens-global-space">Espace Confluence cible</Label>
                      <Select
                        inputId="lotlens-global-space"
                        options={spaceOptions}
                        value={spaceOptions.find((o) => o.value === selectedSpaceId)}
                        placeholder="Choisir un espace Confluence"
                        onChange={(opt: SelectOption | null) => {
                          if (opt?.value) {
                            setSelectedSpaceId(opt.value);
                          }
                        }}
                      />
                    </Stack>
                  </Box>

                  <LoadingButton
                    appearance="primary"
                    isLoading={isSeeding}
                    isDisabled={projects.length === 0 || spaces.length === 0}
                    onClick={handleSeedDemo}
                  >
                    Initialiser le scénario démo (Bobo-Dioulasso — Lot B17)
                  </LoadingButton>
                </Inline>
              </Stack>
            </Box>
          </Stack>
        </Box>

        {bootstrapWarnings.length > 0 && (
          <SectionMessage appearance="warning" title="Vérification des accès produits">
            <Stack space="space.050">
              {bootstrapWarnings.map((w, i) => (
                <Text key={i} size="small">
                  • {w}
                </Text>
              ))}
            </Stack>
          </SectionMessage>
        )}

        {statusNotice && (
          <SectionMessage appearance="success" title="Mise à jour LotLens">
            <Text>{statusNotice}</Text>
          </SectionMessage>
        )}

        {errorMessage && (
          <SectionMessage appearance="error" title="Erreur">
            <Text>{errorMessage}</Text>
          </SectionMessage>
        )}

        <Tabs
          id="lotlens-global-tabs"
          selected={activeTab}
          onChange={(index: number) => setActiveTab(index)}
        >
          <TabList>
            <Tab>
              Enquête active {investigation ? `(${investigation.incidentIssueKey})` : ''}
            </Tab>
            <Tab>Tous les incidents ({incidents.length})</Tab>
            <Tab>Guide de démonstration & Architecture</Tab>
          </TabList>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              {isLoadingInvestigation && !investigation ? (
                <Inline space="space.150" alignBlock="center">
                  <Spinner size="medium" />
                  <Text>Lecture des pages Confluence et calcul VOI en cours…</Text>
                </Inline>
              ) : investigation ? (
                <Stack space="space.250">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Heading size="medium">
                        {investigation.incidentIssueKey} — {investigation.factoryName}
                      </Heading>
                      <Lozenge appearance="removed">Lot {investigation.defectiveLotCode}</Lozenge>
                    </Inline>
                    <Link
                      href={
                        siteBaseUrl
                          ? `${siteBaseUrl}/browse/${investigation.incidentIssueKey}`
                          : `/browse/${investigation.incidentIssueKey}`
                      }
                      openNewTab
                    >
                      Ouvrir le ticket dans Jira
                    </Link>
                  </Inline>

                  <ScopeSummary investigation={investigation} />

                  <EvidenceRankList
                    rankedEvidence={investigation.rankedEvidence}
                    creatingForId={creatingForId}
                    onRequestProof={handleRequestProof}
                  />

                  <LineageTable
                    palletEvaluations={investigation.palletEvaluations}
                    runEvaluations={investigation.runEvaluations}
                  />

                  <WhatIfSimulator investigation={investigation} />
                </Stack>
              ) : (
                <EmptyState
                  header="Aucune enquête LotLens active"
                  description="Cliquez sur « Initialiser le scénario démo (Bobo-Dioulasso — Lot B17) » ci-dessus pour créer automatiquement un incident Jira, 4 vraies pages Confluence de registres et lancer votre première enquête."
                  primaryAction={
                    <LoadingButton
                      appearance="primary"
                      isLoading={isSeeding}
                      isDisabled={projects.length === 0 || spaces.length === 0}
                      onClick={handleSeedDemo}
                    >
                      Initialiser le scénario démo (Bobo-Dioulasso — Lot B17)
                    </LoadingButton>
                  }
                />
              )}
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              <Box xcss={tableOuterStyle}>
                <DynamicTable
                  head={incidentHead}
                  rows={incidentRows}
                  emptyView={
                    <Text>
                      Aucun incident enregistré dans Forge Storage pour le moment.
                    </Text>
                  }
                />
              </Box>
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              <Stack space="space.200">
                <Box xcss={heroCardStyle}>
                  <Stack space="space.150">
                    <Heading size="small">Scénario de démonstration en direct (5 minutes)</Heading>
                    <List type="ordered">
                      <ListItem>
                        <Text>
                          Cliquez sur <Code>Initialiser le scénario démo (Bobo-Dioulasso — Lot B17)</Code> :
                          LotLens crée un vrai ticket Jira d’incident et 4 vraies pages Confluence
                          (RUN-L1-AM = B17, RUN-L1-PM = [MANQUANT], RUN-L2-AM = B16, RUN-L2-PM = [MANQUANT]).
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Observez le classement VOI : <Code>EV-L1-PM</Code> arrive #1 car la palette
                          <Code>PAL-02</Code> (2 500 btl, Ouagadougou) part dans moins de 4h et la
                          palette mixte <Code>PAL-05</Code> (2 000 btl, Abidjan) dépend de ce lot.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Testez le simulateur <Code>What-If</Code> (<Code>B16</Code> vs <Code>B17</Code>)
                          pour visualiser la bascule instantanée de la palette mixte <Code>PAL-05</Code>.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Cliquez sur <Code>Demander cette preuve</Code> : LotLens interroge Atlassian
                          Teamwork Graph (avec fallback Confluence/Jira documenté) et crée un vrai ticket
                          Jira de vérification assigné avec lien direct vers la page Confluence.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Ouvrez la vraie page Confluence de <Code>RUN-L1-PM</Code>, remplacez
                          <Code>[MANQUANT]</Code> par <Code>B16</Code> (ou <Code>B17</Code>), publiez,
                          puis cliquez sur <Code>Réanalyser</Code> : le graphe et les économies de rappel
                          se recalculent en direct.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Interrogez l’agent <Code>LotLens Investigator</Code> dans Rovo Chat (ou via
                          le serveur MCP <Code>lotlens-mcp</Code>) : les 4 actions déterministes fonctionnent
                          sans aucun coût Forge LLM.
                        </Text>
                      </ListItem>
                    </List>
                  </Stack>
                </Box>

                <SectionMessage
                  appearance="information"
                  title="Architecture technique & garanties"
                >
                  <List type="unordered">
                    <ListItem>
                      <Text>
                        Moteur TypeScript déterministe pur : propagation tri-états sur DAG (règle de
                        précaution CONFIRMED &gt; UNCERTAIN &gt; CLEARED) + Value of Information pondérée
                        par l’urgence d’expédition.
                      </Text>
                    </ListItem>
                    <ListItem>
                      <Text>
                        Zéro Forge LLM payant : toute l’intelligence mathématique tourne dans Forge Node.js
                        et expose 4 actions natives pour <Code>rovo:agent</Code> et <Code>rovo:mcp</Code>.
                      </Text>
                    </ListItem>
                    <ListItem>
                      <Text>
                        Teamwork Graph réel : requêtes GraphQL curées (<Code>atlassianUserContent</Code>,{' '}
                        <Code>atlassianTeamsBySpace</Code>) via <Code>api.asUser().requestTeamworkGraph</Code> avec
                        fallback gracieux sur l’historique de versions Confluence v2 et Jira v3.
                      </Text>
                    </ListItem>
                    <ListItem>
                      <Text>
                        Contrôle humain permanent : LotLens ne déclenche jamais de rappel produit automatiquement.
                      </Text>
                    </ListItem>
                  </List>
                </SectionMessage>
              </Stack>
            </Box>
          </TabPanel>
        </Tabs>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <GlobalPageApp />
  </React.StrictMode>
);
