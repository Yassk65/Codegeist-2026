import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  CodeBlock,
  DynamicTable,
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
import { DecisionSignOff } from './components/DecisionSignOff';
import { CustomInvestigationBuilder } from './components/CustomInvestigationBuilder';
import { ErrorBoundary } from './components/ErrorBoundary';
import { fmtNum, safeNumber } from './utils/format';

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
  incidents?: IncidentSummaryItem[];
}

interface SelectOption {
  label: string;
  value: string;
}

const MCP_ENDPOINT_URL = 'https://mcp.atlassian.com/forge/23b21bb2-9917-4000-98cd-1ac13f0c4af3';

const pageShellStyle = xcss({
  padding: 'space.300',
  maxWidth: '1260px',
});

const heroCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.250',
});

const sampleDrawerStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border.discovery',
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
  const [recordingForNodeId, setRecordingForNodeId] = useState<string | null>(null);
  const [deletingIssueKey, setDeletingIssueKey] = useState<string | null>(null);
  const [rovoAvailable, setRovoAvailable] = useState(false);
  const [showSampleDrawer, setShowSampleDrawer] = useState(false);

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
        if (res.siteBaseUrl) {
          setSiteBaseUrl(res.siteBaseUrl);
        }
        if (res.incidents) {
          setIncidents(res.incidents);
        }
        if (announce) {
          showFlag({
            id: `lotlens-global-refresh-${Date.now()}`,
            title: `Re-analyzed ${res.investigation.incidentIssueKey} live`,
            description: `${fmtNum(res.investigation.metrics.completeRecordsCount)}/${fmtNum(res.investigation.metrics.totalRecordsCount)} Confluence logs complete.`,
            type: 'success',
            isAutoDismiss: true,
          });
        }
      } else {
        setInvestigation(null);
      }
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
      const boot = (await invoke<BootstrapResponse>('getBootstrapOptions')) as
        | Partial<BootstrapResponse>
        | undefined;
      const loadedProjects = Array.isArray(boot?.projects) ? boot.projects : [];
      const loadedSpaces = Array.isArray(boot?.spaces) ? boot.spaces : [];
      const loadedIncidents = Array.isArray(boot?.incidents) ? boot.incidents : [];
      const loadedWarnings = Array.isArray(boot?.warnings) ? boot.warnings : [];

      setProjects(loadedProjects);
      setSpaces(loadedSpaces);
      setIncidents(loadedIncidents);
      setSiteBaseUrl(boot?.siteBaseUrl);
      setBootstrapWarnings(loadedWarnings);

      if (loadedProjects.length > 0) {
        setSelectedProjectKey((prev) => prev || loadedProjects[0].key);
      }
      if (loadedSpaces.length > 0) {
        setSelectedSpaceId((prev) => prev || loadedSpaces[0].id);
      }

      const targetKey = boot?.activeIssueKey ?? loadedIncidents[0]?.incidentIssueKey;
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
  }, [loadBootstrap]);

  const handleSeedDemo = async () => {
    setIsSeeding(true);
    setErrorMessage(null);
    setStatusNotice(null);

    try {
      const res = (await invoke<{
        seed: SeedDemoResult;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      }>('seedDemoScenario', {
        projectKey: selectedProjectKey || undefined,
        spaceId: selectedSpaceId || undefined,
      })) as {
        seed: SeedDemoResult;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      };

      setInvestigation(res.investigation);
      setSelectedIssueKey(res.seed.incidentIssueKey);
      setIncidents(res.incidents);
      setShowSampleDrawer(false);
      setActiveTab(0);
      setStatusNotice(
        `Sample scenario ready: created Jira incident ${res.seed.incidentIssueKey} + 4 real Confluence production logs in space "${res.seed.confluenceSpaceName}".`
      );
      showFlag({
        id: `lotlens-global-seed-${Date.now()}`,
        title: `Sample recall ready (${res.seed.incidentIssueKey})`,
        description: '4 real Confluence logs created (2 complete, 2 with [MISSING]).',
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
          : `Created Jira verification ticket ${res.task.issueKey} assigned to ${res.task.assigneeName}.`
      );
      await fetchInvestigationByKey(investigation.incidentIssueKey, false);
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
        incidents: IncidentSummaryItem[];
      };

      setInvestigation(res.investigation);
      if (Array.isArray(res.incidents)) {
        setIncidents(res.incidents);
      }
      setStatusNotice(
        `Updated Confluence log "${res.updatedPage.title}" to v${res.updatedPage.versionNumber} (${evidence.fieldKey} = ${res.verifiedLotCode}) and recalculated recall scope live.`
      );
      showFlag({
        id: `lotlens-global-verify-${Date.now()}`,
        title: `Verified ${evidence.nodeCode} = ${res.verifiedLotCode}`,
        description: `Confluence updated to v${res.updatedPage.versionNumber}.`,
        type: 'success',
        isAutoDismiss: true,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setRecordingForNodeId(null);
    }
  };

  const handleDeleteIncident = async (issueKey: string) => {
    setDeletingIssueKey(issueKey);
    setErrorMessage(null);
    try {
      const updatedIndex = (await invoke<{
        activeIssueKey?: string;
        incidents: IncidentSummaryItem[];
      }>('deleteIncident', { issueKey })) as {
        activeIssueKey?: string;
        incidents: IncidentSummaryItem[];
      };

      const remaining = Array.isArray(updatedIndex?.incidents) ? updatedIndex.incidents : [];
      setIncidents(remaining);
      setStatusNotice(
        `Removed ${issueKey} from LotLens tracking (the Jira issue and Confluence pages remain untouched).`
      );
      showFlag({
        id: `lotlens-delete-${Date.now()}`,
        title: `Removed ${issueKey} from LotLens`,
        description: 'Untracked from Forge Storage.',
        type: 'success',
        isAutoDismiss: true,
      });

      if (selectedIssueKey === issueKey) {
        const nextKey = updatedIndex?.activeIssueKey ?? remaining[0]?.incidentIssueKey ?? '';
        setSelectedIssueKey(nextKey);
        if (nextKey) {
          await fetchInvestigationByKey(nextKey, false);
        } else {
          setInvestigation(null);
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingIssueKey(null);
    }
  };

  const handleOpenRovo = async () => {
    const prompt = investigation
      ? `Analyze quality incident ${investigation.incidentIssueKey} (${investigation.factoryName}, defective lot ${investigation.defectiveLotCode}), explain why the #1 missing proof ranks first by VOI, and identify its owner via Atlassian Teamwork Graph.`
      : 'Analyze the active LotLens incident and rank the missing proofs by Value of Information.';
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

  const incidentSwitchOptions: SelectOption[] = incidents.map((inc) => ({
    label: `${inc.incidentIssueKey} — ${inc.factoryName} (Lot ${inc.defectiveLotCode})`,
    value: inc.incidentIssueKey,
  }));

  const incidentHead = {
    cells: [
      { key: 'key', content: 'Jira Incident', isSortable: true },
      { key: 'factory', content: 'Facility & Product' },
      { key: 'lot', content: 'Defective Lot' },
      { key: 'scope', content: 'Unit Scope Breakdown' },
      { key: 'missing', content: 'Missing Proofs' },
      { key: 'decision', content: 'Sign-Off' },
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
                  <Lozenge appearance="inprogress">Active</Lozenge>
                )}
                {inc.isCustom && <Lozenge appearance="new">Custom</Lozenge>}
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
          key: safeNumber(inc.totalBottles),
          content: (
            <Stack space="space.050">
              <Text size="small">Total: {fmtNum(inc.totalBottles)} units</Text>
              {typeof inc.uncertainBottles === 'number' &&
                Number.isFinite(inc.uncertainBottles) && (
                  <Text size="small" color="color.text.subtle">
                    Confirmed: {fmtNum(inc.confirmedBottles)} · Uncertain:{' '}
                    {fmtNum(inc.uncertainBottles)} · Cleared: {fmtNum(inc.clearedBottles)}
                  </Text>
                )}
            </Stack>
          ),
        },
        {
          key: safeNumber(inc.missingEvidenceCount),
          content:
            typeof inc.missingEvidenceCount === 'number' &&
            Number.isFinite(inc.missingEvidenceCount) ? (
              <Badge appearance={inc.missingEvidenceCount > 0 ? 'important' : 'added'} max={false}>
                {inc.missingEvidenceCount}
              </Badge>
            ) : (
              <Text size="small" color="color.text.subtlest">
                —
              </Text>
            ),
        },
        {
          key: inc.latestDecisionLabel ?? 'pending',
          content: inc.latestDecisionLabel ? (
            <Lozenge appearance="success">{inc.latestDecisionLabel.split(' (')[0]}</Lozenge>
          ) : (
            <Lozenge appearance="default">Pending Sign-Off</Lozenge>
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
                Inspect
              </Button>
              <LinkButton appearance="subtle" spacing="compact" href={jiraUrl} target="_blank">
                Open Jira
              </LinkButton>
              <LoadingButton
                appearance="subtle"
                spacing="compact"
                isLoading={deletingIssueKey === inc.incidentIssueKey}
                onClick={() => void handleDeleteIncident(inc.incidentIssueKey)}
              >
                Delete
              </LoadingButton>
            </Inline>
          ),
        },
      ],
    };
  });

  const mcpToolsHead = {
    cells: [
      { key: 'tool', content: 'Action / MCP Tool Key' },
      { key: 'verb', content: 'Verb' },
      { key: 'purpose', content: 'Deterministic Capability (Zero Paid Forge LLM)' },
    ],
  };

  const mcpToolsRows = [
    {
      key: 'analyze-lot-graph',
      cells: [
        { key: 'tool', content: <Code>analyze-lot-graph</Code> },
        { key: 'verb', content: <Lozenge appearance="inprogress">GET</Lozenge> },
        {
          key: 'purpose',
          content: (
            <Text size="small">
              Reads live Confluence v2 logs, propagates tri-state risk on DAG, ranks missing proofs
              by urgency-weighted VOI, syncs Jira statuses, and returns Teamwork Graph context.
            </Text>
          ),
        },
      ],
    },
    {
      key: 'find-proof-owner',
      cells: [
        { key: 'tool', content: <Code>find-proof-owner</Code> },
        { key: 'verb', content: <Lozenge appearance="inprogress">GET</Lozenge> },
        {
          key: 'purpose',
          content: (
            <Text size="small">
              Queries Atlassian Teamwork Graph (atlassianUserContent, atlassianTeamsBySpace,
              atlassianTeamMembers) with transparent Confluence/Jira fallbacks.
            </Text>
          ),
        },
      ],
    },
    {
      key: 'simulate-resolution',
      cells: [
        { key: 'tool', content: <Code>simulate-resolution</Code> },
        { key: 'verb', content: <Lozenge appearance="inprogress">GET</Lozenge> },
        {
          key: 'purpose',
          content: (
            <Text size="small">
              Runs read-only counterfactual simulations to preview mixed-pallet transitions, recall
              savings, and updated VOI priorities.
            </Text>
          ),
        },
      ],
    },
    {
      key: 'create-verification-task',
      cells: [
        { key: 'tool', content: <Code>create-verification-task</Code> },
        { key: 'verb', content: <Lozenge appearance="moved">CREATE</Lozenge> },
        {
          key: 'purpose',
          content: (
            <Text size="small">
              Creates a real linked Jira verification ticket assigned to the discovered proof owner
              with a direct link to the incomplete Confluence page.
            </Text>
          ),
        },
      ],
    },
  ];

  if (isBootstrapping) {
    return (
      <Box xcss={pageShellStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="large" />
          <Stack space="space.050">
            <Heading size="small">Loading LotLens…</Heading>
            <Text color="color.text.subtle">
              Connecting to Jira projects, Confluence spaces, and active quality investigations.
            </Text>
          </Stack>
        </Inline>
      </Box>
    );
  }

  return (
    <Box xcss={pageShellStyle}>
      <Stack space="space.250">
        <Box xcss={heroCardStyle}>
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Icon glyph="data-flow" label="" size="medium" color="color.icon.information" />
                  <Heading size="large">LotLens</Heading>
                  <Lozenge appearance="new">Quality Traceability</Lozenge>
                </Inline>
                <Text size="small" color="color.text.subtle">
                  Production lineage risk propagation, Value-of-Information proof ranking, and
                  human-in-the-loop recall control across Jira, Confluence, Teamwork Graph, Rovo,
                  and MCP.
                </Text>
              </Stack>

              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Button appearance="primary" onClick={() => setActiveTab(1)}>
                  + New Investigation
                </Button>
                {investigation && (
                  <LoadingButton
                    appearance="default"
                    isLoading={isLoadingInvestigation}
                    onClick={() => void fetchInvestigationByKey(investigation.incidentIssueKey, true)}
                  >
                    Re-analyze Live
                  </LoadingButton>
                )}
                {rovoAvailable && (
                  <Button appearance="subtle" onClick={handleOpenRovo}>
                    Ask Rovo
                  </Button>
                )}
                <Button
                  appearance="subtle"
                  onClick={() => setShowSampleDrawer((prev) => !prev)}
                >
                  {showSampleDrawer ? 'Hide Sample Loader' : 'Load Sample Scenario'}
                </Button>
              </Inline>
            </Inline>

            {showSampleDrawer && (
              <Box xcss={sampleDrawerStyle}>
                <Stack space="space.150">
                  <Stack space="space.050">
                    <Inline space="space.075" alignBlock="center">
                      <Lozenge appearance="inprogress">1-Click Evaluation Sandbox</Lozenge>
                      <Text weight="semibold" size="small">
                        SunPeak Beverages — Plant #04 (Defective Cap Lot B17 · 12,000 bottles)
                      </Text>
                    </Inline>
                    <Text size="small" color="color.text.subtle">
                      Creates a real Jira quality incident + 4 real Confluence shift logs (2 complete,
                      2 with [MISSING], mixed pallet PAL-05, &lt;4h Miami dispatch) so evaluators can
                      test the full end-to-end workflow immediately.
                    </Text>
                  </Stack>

                  <Inline space="space.200" shouldWrap alignBlock="end">
                    <Box xcss={xcss({ minWidth: '220px', flexGrow: 1 })}>
                      <Stack space="space.050">
                        <Label labelFor="lotlens-global-project">Target Jira Project</Label>
                        <Select
                          inputId="lotlens-global-project"
                          options={projectOptions}
                          value={projectOptions.find((o) => o.value === selectedProjectKey)}
                          placeholder="Select a Jira project"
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
                        <Label labelFor="lotlens-global-space">Target Confluence Space</Label>
                        <Select
                          inputId="lotlens-global-space"
                          options={spaceOptions}
                          value={spaceOptions.find((o) => o.value === selectedSpaceId)}
                          placeholder="Select a Confluence space"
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
                      Launch Sample Recall (Lot B17)
                    </LoadingButton>
                  </Inline>
                </Stack>
              </Box>
            )}
          </Stack>
        </Box>

        {bootstrapWarnings.length > 0 && (
          <SectionMessage appearance="warning" title="Product access notice">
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
          <SectionMessage appearance="success" title="LotLens update">
            <Text>{statusNotice}</Text>
          </SectionMessage>
        )}

        {errorMessage && (
          <SectionMessage appearance="error" title="Error">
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
              Active Investigation {investigation ? `(${investigation.incidentIssueKey})` : ''}
            </Tab>
            <Tab>New Investigation</Tab>
            <Tab>All Investigations ({incidents.length})</Tab>
            <Tab>Rovo, MCP &amp; Integrations</Tab>
          </TabList>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              {isLoadingInvestigation && !investigation ? (
                <Inline space="space.150" alignBlock="center">
                  <Spinner size="medium" />
                  <Text>Reading live Confluence logs, syncing Jira statuses, and computing VOI…</Text>
                </Inline>
              ) : investigation ? (
                <Stack space="space.250">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Heading size="medium">
                        {investigation.incidentIssueKey} — {investigation.factoryName}
                      </Heading>
                      <Lozenge appearance="removed">Lot {investigation.defectiveLotCode}</Lozenge>
                      {investigation.isCustom && <Lozenge appearance="new">Custom Lineage</Lozenge>}
                    </Inline>

                    <Inline space="space.150" alignBlock="center" shouldWrap>
                      {incidentSwitchOptions.length > 1 && (
                        <Box xcss={xcss({ minWidth: '280px' })}>
                          <Select
                            inputId="lotlens-active-switcher"
                            options={incidentSwitchOptions}
                            value={incidentSwitchOptions.find((o) => o.value === selectedIssueKey)}
                            onChange={(opt: SelectOption | null) => {
                              if (opt?.value && opt.value !== selectedIssueKey) {
                                void fetchInvestigationByKey(opt.value, false);
                              }
                            }}
                          />
                        </Box>
                      )}
                      <Link
                        href={
                          siteBaseUrl
                            ? `${siteBaseUrl}/browse/${investigation.incidentIssueKey}`
                            : `/browse/${investigation.incidentIssueKey}`
                        }
                        openNewTab
                      >
                        Open Incident in Jira
                      </Link>
                    </Inline>
                  </Inline>

                  <ScopeSummary investigation={investigation} />

                  <EvidenceRankList
                    rankedEvidence={investigation.rankedEvidence}
                    defectiveLotCode={investigation.defectiveLotCode}
                    cleanLotCode={investigation.clearedLotCodes[0] ?? 'B16'}
                    creatingForId={creatingForId}
                    recordingForNodeId={recordingForNodeId}
                    onRequestProof={handleRequestProof}
                    onRecordVerifiedProof={handleRecordVerifiedProof}
                  />

                  <LineageTable
                    rawLotEvaluations={investigation.rawLotEvaluations}
                    palletEvaluations={investigation.palletEvaluations}
                    runEvaluations={investigation.runEvaluations}
                    edges={investigation.edges}
                  />

                  <WhatIfSimulator investigation={investigation} />

                  <DecisionSignOff
                    investigation={investigation}
                    onInvestigationUpdated={(updated, updatedIncidents) => {
                      setInvestigation(updated);
                      if (updatedIncidents) {
                        setIncidents(updatedIncidents);
                      }
                    }}
                  />
                </Stack>
              ) : (
                <Box xcss={heroCardStyle}>
                  <Stack space="space.200" alignInline="center">
                    <Icon glyph="data-flow" label="" size="medium" color="color.icon.information" />
                    <Heading size="medium">Start a Production Recall Investigation</Heading>
                    <Text color="color.text.subtle" align="center">
                      Import a real ERP/MES batch CSV manifest or link existing Confluence shift
                      logs to trace defective supplier lots — or load our 1-click sample scenario
                      (SunPeak Beverages Plant #04) to evaluate the full workflow right away.
                    </Text>
                    <Inline space="space.150" alignInline="center" shouldWrap>
                      <Button appearance="primary" onClick={() => setActiveTab(1)}>
                        + New Investigation (ERP CSV / Confluence)
                      </Button>
                      <LoadingButton
                        appearance="default"
                        isLoading={isSeeding}
                        isDisabled={projects.length === 0 || spaces.length === 0}
                        onClick={handleSeedDemo}
                      >
                        Load Sample Scenario (SunPeak Plant #04 — Lot B17)
                      </LoadingButton>
                    </Inline>
                  </Stack>
                </Box>
              )}
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              <CustomInvestigationBuilder
                projects={projects}
                spaces={spaces}
                defaultProjectKey={selectedProjectKey}
                defaultSpaceId={selectedSpaceId}
                onCreated={(seed, inv, updatedIncidents) => {
                  setInvestigation(inv);
                  setSelectedIssueKey(seed.incidentIssueKey);
                  setIncidents(updatedIncidents);
                  setStatusNotice(
                    `Investigation ${seed.incidentIssueKey} created for ${inv.factoryName} (${inv.productName}).`
                  );
                  setActiveTab(0);
                }}
              />
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              <Box xcss={tableOuterStyle}>
                {incidentRows.length > 0 ? (
                  <DynamicTable head={incidentHead} rows={incidentRows} />
                ) : (
                  <Box padding="space.200">
                    <Text color="color.text.subtle">
                      No quality investigations stored in Forge Storage yet.
                    </Text>
                  </Box>
                )}
              </Box>
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.250">
              <Stack space="space.200">
                <Box xcss={heroCardStyle}>
                  <Stack space="space.150">
                    <Heading size="small">Atlassian Rovo Agent &amp; Remote MCP Server</Heading>
                    <Text size="small" color="color.text.subtle">
                      LotLens exposes its deterministic traceability engine to both the native{' '}
                      <Code>LotLens Investigator</Code> Rovo Agent and external MCP clients (Claude
                      Desktop, Cursor, Rovo Studio) via Atlassian Remote MCP — with zero paid Forge
                      LLM calls.
                    </Text>
                    <CodeBlock language="text" text={MCP_ENDPOINT_URL} />
                    <Box xcss={tableOuterStyle}>
                      <DynamicTable head={mcpToolsHead} rows={mcpToolsRows} />
                    </Box>
                  </Stack>
                </Box>

                <Box xcss={heroCardStyle}>
                  <Stack space="space.150">
                    <Heading size="small">ERP / MES Batch Import Specification</Heading>
                    <Text size="small" color="color.text.subtle">
                      Export shift-to-pallet genealogy from SAP, Odoo, NetSuite, Ignition MES, or
                      Excel as CSV and paste into <Code>New Investigation</Code> (or directly inside
                      any Jira ticket&apos;s LotLens panel). Mixed pallets are detected automatically
                      whenever multiple runs feed the same pallet code.
                    </Text>
                    <CodeBlock
                      language="text"
                      text={
                        'run,pallet,quantity,destination,urgency,lot_value,operator[,confluence_page_id]\nRUN-A1,PAL-101,1800,Copenhagen Hub (<4h),CRITICAL,S42,Freja Lindqvist\nRUN-A2,PAL-102,2200,Frankfurt Airfreight (<4h),CRITICAL,[MISSING],Lukas Weber\nRUN-A2,PAL-105,600,Nordic Export (<8h),HIGH,[MISSING],Lukas Weber'
                      }
                    />
                  </Stack>
                </Box>

                <Box xcss={heroCardStyle}>
                  <Stack space="space.150">
                    <Heading size="small">End-to-End Verification Walkthrough</Heading>
                    <List type="ordered">
                      <ListItem>
                        <Text>
                          Start a real investigation in <Code>New Investigation</Code> (import an
                          ERP/MES CSV or link existing Confluence pages) — or click{' '}
                          <Code>Load Sample Scenario</Code> for the 1-click SunPeak Beverages Plant
                          #04 walkthrough.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Inspect the <Code>Visual DAG Flow</Code>, VOI priority ranking, and live
                          Atlassian Teamwork Graph context card.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Test counterfactual hypotheses in the <Code>What-If Simulator</Code> to see
                          mixed-pallet convergence and dynamic VOI recalculation without mutating
                          any Confluence page.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Dispatch a real Jira verification ticket via{' '}
                          <Code>Request Proof (Create Jira Ticket)</Code> (live Jira status syncs
                          back automatically), OR click <Code>Record Verified Lot</Code> to write
                          the confirmed lot directly back to the real Confluence page (v2 API) and
                          watch recall costs recalculate immediately.
                        </Text>
                      </ListItem>
                      <ListItem>
                        <Text>
                          Record a human Quality Manager sign-off in <Code>Decision Sign-Off</Code>{' '}
                          (posts an ADF audit comment to Jira) and click{' '}
                          <Code>Publish Official Audit &amp; Quarantine Report to Confluence</Code> to
                          generate the compliance-ready warehouse dossier.
                        </Text>
                      </ListItem>
                    </List>
                  </Stack>
                </Box>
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
    <ErrorBoundary>
      <GlobalPageApp />
    </ErrorBoundary>
  </React.StrictMode>
);
