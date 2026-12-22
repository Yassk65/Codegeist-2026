import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Code,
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
  IncidentSummaryItem,
  InvestigationResult,
  RankedMissingEvidence,
  SeedDemoResult,
  VerificationTaskRef,
} from '../types/graph';
import { ScopeSummary } from './components/ScopeSummary';
import { EvidenceRankList } from './components/EvidenceRankList';
import { LineageTable } from './components/LineageTable';
import { WhatIfSimulator } from './components/WhatIfSimulator';
import { DecisionSignOff } from './components/DecisionSignOff';
import { CustomInvestigationBuilder } from './components/CustomInvestigationBuilder';
import { ErrorBoundary } from './components/ErrorBoundary';
import { fmtNum } from './utils/format';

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
  padding: 'space.200',
});

const IssuePanelApp: React.FC = () => {
  const productContext = useProductContext();
  const issueKey =
    (productContext?.extension as { issue?: { key?: string } } | undefined)?.issue?.key ?? '';

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [creatingForId, setCreatingForId] = useState<string | null>(null);
  const [recordingForNodeId, setRecordingForNodeId] = useState<string | null>(null);
  const [rovoAvailable, setRovoAvailable] = useState(false);
  const [setupMode, setSetupMode] = useState<'REAL_LINEAGE' | 'SAMPLE_SCENARIO'>('REAL_LINEAGE');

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
              title: 'Production graph re-analyzed live',
              description: `${fmtNum(res.investigation.metrics.completeRecordsCount)}/${fmtNum(res.investigation.metrics.totalRecordsCount)} Confluence logs complete · ${fmtNum(res.investigation.metrics.uncertainBottles)} uncertain units.`,
              type: 'success',
              isAutoDismiss: true,
            });
          }
        } else {
          setInvestigation(null);
          setActiveIncidentKey(res.activeIncidentKey);
          const spaces = Array.isArray(res.spaces) ? res.spaces : [];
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
    const checkRovo = async () => {
      try {
        if (typeof rovo?.isEnabled === 'function') {
          const enabled = await rovo.isEnabled();
          setRovoAvailable(Boolean(enabled));
        }
      } catch {
        setRovoAvailable(false);
      }
    };
    void checkRovo();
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
        `Loaded SunPeak Beverages Plant #04 sample scenario: created 4 real Confluence logs in space "${res.seed.confluenceSpaceName}" (2 complete, 2 with [MISSING]).`
      );
      showFlag({
        id: `lotlens-seed-${Date.now()}`,
        title: 'Sample scenario loaded',
        description: `4 real Confluence logs attached to ${res.seed.incidentIssueKey}.`,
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
          ? `Verification ticket ${res.task.issueKey} already exists for ${evidence.nodeCode}.`
          : `Created Jira verification ticket ${res.task.issueKey} assigned to ${res.task.assigneeName} with a direct link to the incomplete Confluence page.`
      );
      showFlag({
        id: `lotlens-task-${Date.now()}`,
        title: res.alreadyExists ? 'Ticket already exists' : `Created ${res.task.issueKey}`,
        description: `Assigned to ${res.task.assigneeName} to verify ${evidence.nodeCode}.`,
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

  const handleRecordVerifiedProof = async (
    evidence: RankedMissingEvidence,
    verifiedLotCode: string,
    verificationNote: string
  ) => {
    if (!investigation) {
      return;
    }
    setRecordingForNodeId(evidence.nodeId);
    setErrorMessage(null);
    try {
      const res = (await invoke<{
        updatedPage: { pageId: string; title: string; url: string; versionNumber: number };
        verifiedLotCode: string;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      }>('recordVerifiedProof', {
        issueKey: investigation.incidentIssueKey,
        nodeId: evidence.nodeId,
        verifiedLotCode,
        verificationNote,
      })) as {
        updatedPage: { pageId: string; title: string; url: string; versionNumber: number };
        verifiedLotCode: string;
        investigation: InvestigationResult;
      };

      setInvestigation(res.investigation);
      setStatusNotice(
        `Updated Confluence log "${res.updatedPage.title}" to v${res.updatedPage.versionNumber} with ${evidence.fieldKey} = ${res.verifiedLotCode} and recalculated the DAG live.`
      );
      showFlag({
        id: `lotlens-verify-${Date.now()}`,
        title: `Verified ${evidence.nodeCode} = ${res.verifiedLotCode}`,
        description: `Confluence updated to v${res.updatedPage.versionNumber} and recall scope recalculated.`,
        type: 'success',
        isAutoDismiss: true,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setRecordingForNodeId(null);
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
        prompt: `Analyze quality incident ${investigation.incidentIssueKey} (${investigation.factoryName}, defective lot ${investigation.defectiveLotCode}), explain why the #1 missing proof ranks first by VOI, and identify its owner via Atlassian Teamwork Graph.`,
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
            <Text weight="semibold">Running LotLens traceability analysis…</Text>
            <Text size="small" color="color.text.subtle">
              Reading live Confluence v2 logs, syncing Jira ticket statuses, and querying Atlassian Teamwork Graph.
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
          <SectionMessage appearance="error" title="Unable to load LotLens">
            <Text>{errorMessage}</Text>
          </SectionMessage>
        )}

        <Box xcss={emptyWrapperStyle}>
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.100" alignBlock="center">
                <Icon glyph="data-flow" label="" size="small" color="color.icon.information" />
                <Heading size="small">No production lineage attached to {issueKey} yet</Heading>
              </Inline>

              <ButtonGroup label="Attachment mode">
                <Button
                  appearance={setupMode === 'REAL_LINEAGE' ? 'primary' : 'subtle'}
                  spacing="compact"
                  onClick={() => setSetupMode('REAL_LINEAGE')}
                >
                  Attach Real Lineage (CSV / Confluence)
                </Button>
                <Button
                  appearance={setupMode === 'SAMPLE_SCENARIO' ? 'primary' : 'subtle'}
                  spacing="compact"
                  onClick={() => setSetupMode('SAMPLE_SCENARIO')}
                >
                  Load Sample Scenario (1-Click)
                </Button>
              </ButtonGroup>
            </Inline>

            {activeIncidentKey && activeIncidentKey !== issueKey && (
              <SectionMessage appearance="information" title="Active investigation on another ticket">
                <Text size="small">
                  Your most recent tracked recall is <Code>{activeIncidentKey}</Code>. Attach a new
                  production lineage to <Code>{issueKey}</Code> below, or open the <Code>LotLens</Code>{' '}
                  global app to switch between investigations.
                </Text>
              </SectionMessage>
            )}
          </Stack>
        </Box>

        {setupMode === 'REAL_LINEAGE' ? (
          <CustomInvestigationBuilder
            spaces={availableSpaces}
            defaultSpaceId={selectedSpaceId}
            existingIssueKey={issueKey}
            onCreated={(_seed, inv) => {
              setInvestigation(inv);
              setStatusNotice(
                `Attached production lineage for ${inv.factoryName} (${inv.productName}) directly onto ${issueKey}.`
              );
            }}
          />
        ) : (
          <Box xcss={emptyWrapperStyle}>
            <Stack space="space.150">
              <Heading size="small">1-Click Sample Recall Scenario (SunPeak Plant #04 — Lot B17)</Heading>
              <Text size="small" color="color.text.subtle">
                Creates 4 real Confluence shift logs (2 complete, 2 with [MISSING], 12,000 bottles,
                mixed pallet PAL-05, &lt;4h Miami dispatch) linked to <Code>{issueKey}</Code> for
                rapid end-to-end evaluation.
              </Text>

              {spaceOptions.length > 0 && (
                <Box xcss={xcss({ maxWidth: '380px' })}>
                  <Stack space="space.050">
                    <Label labelFor="lotlens-panel-space">Target Confluence Space</Label>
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

              <Inline space="space.100">
                <LoadingButton
                  appearance="primary"
                  isLoading={isSeeding}
                  onClick={handleSeedOnThisIssue}
                >
                  Load Sample Scenario on {issueKey}
                </LoadingButton>
              </Inline>
            </Stack>
          </Box>
        )}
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
              <Lozenge appearance="removed">Defective Lot: {investigation.defectiveLotCode}</Lozenge>
            </Inline>
            <Text size="small" color="color.text.subtle">
              {investigation.productName} · Supplier: {investigation.supplierName}
              {investigation.confluenceSpaceName
                ? ` · Confluence Space: ${investigation.confluenceSpaceName}`
                : ''}
            </Text>
          </Stack>

          <Inline space="space.100" alignBlock="center">
            {rovoAvailable && (
              <Button appearance="subtle" onClick={handleOpenRovo}>
                Ask Rovo
              </Button>
            )}
            <LoadingButton
              appearance="primary"
              isLoading={isRefreshing}
              onClick={() => void loadInvestigation(true)}
            >
              Re-analyze
            </LoadingButton>
          </Inline>
        </Inline>
      </Box>

      {statusNotice && (
        <SectionMessage appearance="success" title="Updated">
          <Text>{statusNotice}</Text>
        </SectionMessage>
      )}

      {errorMessage && (
        <SectionMessage appearance="error" title="Error">
          <Text>{errorMessage}</Text>
        </SectionMessage>
      )}

      {investigation.recordReadErrors.length > 0 && (
        <SectionMessage
          appearance="warning"
          title={`${investigation.recordReadErrors.length} Confluence log(s) reported read warnings`}
        >
          <Stack space="space.050">
            {investigation.recordReadErrors.map((re) => (
              <Text key={re.nodeId} size="small">
                • <Code>{re.nodeId}</Code>: {re.message}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <ScopeSummary investigation={investigation} />

      <Tabs id="lotlens-issue-panel-tabs">
        <TabList>
          <Tab>Missing Proofs ({investigation.rankedEvidence.length})</Tab>
          <Tab>Lineage &amp; DAG ({investigation.palletEvaluations.length})</Tab>
          <Tab>What-If Simulator</Tab>
          <Tab>Sign-Off &amp; Audit ({(investigation.decisions ?? []).length})</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <EvidenceRankList
              rankedEvidence={investigation.rankedEvidence}
              defectiveLotCode={investigation.defectiveLotCode}
              cleanLotCode={investigation.clearedLotCodes[0] ?? 'B16'}
              creatingForId={creatingForId}
              recordingForNodeId={recordingForNodeId}
              onRequestProof={handleRequestProof}
              onRecordVerifiedProof={handleRecordVerifiedProof}
            />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <LineageTable
              rawLotEvaluations={investigation.rawLotEvaluations}
              palletEvaluations={investigation.palletEvaluations}
              runEvaluations={investigation.runEvaluations}
              edges={investigation.edges}
            />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <WhatIfSimulator investigation={investigation} />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <DecisionSignOff
              investigation={investigation}
              onInvestigationUpdated={(updated) => setInvestigation(updated)}
            />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <ErrorBoundary>
      <IssuePanelApp />
    </ErrorBoundary>
  </React.StrictMode>
);
