import React, { useEffect, useState } from 'react';
import { invoke, showFlag } from '@forge/bridge';
import {
  Box,
  Checkbox,
  Heading,
  Icon,
  Inline,
  Label,
  Link,
  LinkButton,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Text,
  TextArea,
  Textfield,
  xcss,
} from '@forge/react';
import {
  IncidentSummaryItem,
  InvestigationResult,
  PublishedAuditReportRef,
  QualityDecisionRecord,
  QualityDecisionType,
} from '../../types/graph';
import { fmtNum, fmtUsd, safeNumber } from '../utils/format';

interface DecisionSignOffProps {
  investigation: InvestigationResult;
  onInvestigationUpdated: (
    investigation: InvestigationResult,
    incidents?: IncidentSummaryItem[]
  ) => void;
}

interface DecisionOption {
  label: string;
  value: QualityDecisionType;
}

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
});

const historyItemStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

const publishedBannerStyle = xcss({
  backgroundColor: 'color.background.success',
  borderColor: 'color.border.success',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

const DECISION_OPTIONS: DecisionOption[] = [
  {
    label: 'Hold for Verification — Await Missing Confluence Proofs',
    value: 'HOLD_FOR_VERIFICATION',
  },
  {
    label: 'Targeted Recall Approved — Isolate CONFIRMED & Release CLEARED Pallets',
    value: 'TARGETED_RECALL_APPROVED',
  },
  {
    label: 'Full Containment Hold — Freeze Confirmed + Uncertain Scope',
    value: 'FULL_CONTAINMENT_HOLD',
  },
];

function decisionLozengeAppearance(
  type: QualityDecisionType
): 'success' | 'moved' | 'removed' {
  if (type === 'TARGETED_RECALL_APPROVED') {
    return 'success';
  }
  if (type === 'FULL_CONTAINMENT_HOLD') {
    return 'removed';
  }
  return 'moved';
}

export const DecisionSignOff: React.FC<DecisionSignOffProps> = ({
  investigation,
  onInvestigationUpdated,
}) => {
  const defaultDecision: QualityDecisionType =
    safeNumber(investigation.metrics?.missingEvidenceCount) === 0
      ? 'TARGETED_RECALL_APPROVED'
      : 'HOLD_FOR_VERIFICATION';

  const [selectedDecision, setSelectedDecision] = useState<QualityDecisionType>(defaultDecision);
  const [rationale, setRationale] = useState<string>('');
  const [postComment, setPostComment] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPublishingReport, setIsPublishingReport] = useState(false);

  const [unitCostInput, setUnitCostInput] = useState<string>(
    String(safeNumber(investigation.unitRecallCostUsd, 1.25))
  );
  const [isUpdatingCost, setIsUpdatingCost] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setUnitCostInput(String(safeNumber(investigation.unitRecallCostUsd, 1.25)));
    setSelectedDecision(
      safeNumber(investigation.metrics?.missingEvidenceCount) === 0
        ? 'TARGETED_RECALL_APPROVED'
        : 'HOLD_FOR_VERIFICATION'
    );
  }, [
    investigation.incidentIssueKey,
    investigation.unitRecallCostUsd,
    investigation.metrics?.missingEvidenceCount,
  ]);

  const decisions = Array.isArray(investigation.decisions) ? investigation.decisions : [];

  const handleRecordDecision = async () => {
    setIsSubmitting(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = (await invoke<{
        decisionRecord: QualityDecisionRecord;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      }>('recordQualityDecision', {
        issueKey: investigation.incidentIssueKey,
        decision: selectedDecision,
        rationale,
        postJiraComment: postComment,
      })) as {
        decisionRecord: QualityDecisionRecord;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      };

      onInvestigationUpdated(res.investigation, res.incidents);
      setRationale('');
      const msg = res.decisionRecord.jiraCommentId
        ? `Signed off "${res.decisionRecord.label}" and posted the structured audit summary comment to ${investigation.incidentIssueKey}.`
        : `Signed off "${res.decisionRecord.label}" and stored in Forge Storage.`;
      setFeedback(msg);
      showFlag({
        id: `lotlens-decision-${Date.now()}`,
        title: 'Quality decision recorded',
        description: res.decisionRecord.label,
        type: 'success',
        isAutoDismiss: true,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePublishAuditReport = async () => {
    setIsPublishingReport(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = (await invoke<{
        auditReport: PublishedAuditReportRef;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      }>('publishAuditReport', {
        issueKey: investigation.incidentIssueKey,
      })) as {
        auditReport: PublishedAuditReportRef;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      };

      onInvestigationUpdated(res.investigation, res.incidents);
      setFeedback(
        `Published official Recall & Warehouse Quarantine Audit Report "${res.auditReport.title}" to Confluence and linked it on Jira ${investigation.incidentIssueKey}.`
      );
      showFlag({
        id: `lotlens-report-${Date.now()}`,
        title: 'Official Audit Report published to Confluence',
        description: `Linked on Jira issue ${investigation.incidentIssueKey}.`,
        type: 'success',
        isAutoDismiss: true,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsPublishingReport(false);
    }
  };

  const handleUpdateEconomics = async () => {
    const parsed = Number.parseFloat(unitCostInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setErrorMsg('Please enter a valid positive unit recall cost in USD (e.g., 1.25).');
      return;
    }
    setIsUpdatingCost(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = (await invoke<{
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      }>('updateEconomics', {
        issueKey: investigation.incidentIssueKey,
        unitRecallCostUsd: parsed,
      })) as {
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      };
      onInvestigationUpdated(res.investigation, res.incidents);
      setFeedback(`Updated unit recall cost to ${fmtUsd(parsed)} / unit and recalculated exposure.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsUpdatingCost(false);
    }
  };

  return (
    <Stack space="space.200">
      {feedback && (
        <SectionMessage appearance="success" title="Saved">
          <Text>{feedback}</Text>
        </SectionMessage>
      )}
      {errorMsg && (
        <SectionMessage appearance="error" title="Action failed">
          <Text>{errorMsg}</Text>
        </SectionMessage>
      )}

      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Heading size="small">Human-in-the-Loop Quality Sign-Off</Heading>
            <Text size="small" color="color.text.subtle">
              LotLens never triggers product recalls automatically. Record an explicit Quality
              Manager sign-off and publish an auditable traceability summary directly onto Jira{' '}
              {investigation.incidentIssueKey}.
            </Text>
          </Stack>

          <Stack space="space.050">
            <Label labelFor="lotlens-decision-select">Quality Decision</Label>
            <Select
              inputId="lotlens-decision-select"
              options={DECISION_OPTIONS}
              value={DECISION_OPTIONS.find((o) => o.value === selectedDecision)}
              onChange={(opt: DecisionOption | null) => {
                if (opt?.value) {
                  setSelectedDecision(opt.value);
                }
              }}
            />
          </Stack>

          <Stack space="space.050">
            <Label labelFor="lotlens-decision-rationale">
              Quality Manager Rationale (included in Jira audit comment)
            </Label>
            <TextArea
              id="lotlens-decision-rationale"
              placeholder="e.g., Verified shift logs in Confluence; isolating confirmed pallets and releasing cleared stock to cold chain."
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
            />
          </Stack>

          <Checkbox
            label={`Post structured ADF Audit Report comment on Jira issue ${investigation.incidentIssueKey}`}
            isChecked={postComment}
            onChange={(e) => setPostComment(Boolean(e.target.checked))}
          />

          <Inline space="space.100" shouldWrap>
            <LoadingButton
              appearance="primary"
              isLoading={isSubmitting}
              onClick={handleRecordDecision}
            >
              Record Quality Sign-Off
            </LoadingButton>
          </Inline>
        </Stack>
      </Box>

      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Inline space="space.075" alignBlock="center">
              <Icon glyph="page" label="" size="small" color="color.icon.information" />
              <Heading size="small">Official Recall &amp; Warehouse Quarantine Dossier (Confluence)</Heading>
            </Inline>
            <Text size="small" color="color.text.subtle">
              Publish a compliance-ready ISO 22000 / FDA / HACCP traceability report directly to
              Confluence with pallet-level warehouse Quarantine vs. Release instructions, Confluence
              log versions, financial savings, and signed decisions — and link it automatically on
              Jira {investigation.incidentIssueKey}.
            </Text>
          </Stack>

          {investigation.auditReport && (
            <Box xcss={publishedBannerStyle}>
              <Stack space="space.075">
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Lozenge appearance="success" isBold>
                    OFFICIAL REPORT PUBLISHED
                  </Lozenge>
                  <Text size="small" color="color.text.subtle">
                    Published by {investigation.auditReport.publishedByName} ·{' '}
                    {(investigation.auditReport.publishedAt ?? '').slice(0, 16).replace('T', ' ')} UTC
                  </Text>
                </Inline>
                <Text size="small" weight="semibold">
                  {investigation.auditReport.title}
                </Text>
                <Inline space="space.100">
                  <Link href={investigation.auditReport.url} openNewTab>
                    Open Confluence Audit &amp; Quarantine Dossier
                  </Link>
                </Inline>
              </Stack>
            </Box>
          )}

          <Inline space="space.100" shouldWrap>
            <LoadingButton
              appearance={investigation.auditReport ? 'default' : 'primary'}
              isLoading={isPublishingReport}
              onClick={handlePublishAuditReport}
            >
              {investigation.auditReport
                ? 'Publish Updated Audit Dossier to Confluence'
                : 'Publish Official Audit & Quarantine Report to Confluence'}
            </LoadingButton>
            {investigation.auditReport && (
              <LinkButton
                appearance="subtle"
                href={investigation.auditReport.url}
                target="_blank"
              >
                View Latest Report
              </LinkButton>
            )}
          </Inline>
        </Stack>
      </Box>

      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Heading size="small">Recall Cost Parameters</Heading>
            <Text size="small" color="color.text.subtle">
              Adjust unit recall cost (logistics + destruction + retail chargeback per unit)
              to recalculate financial exposure and savings live.
            </Text>
          </Stack>

          <Inline space="space.150" alignBlock="end" shouldWrap>
            <Box xcss={xcss({ maxWidth: '220px' })}>
              <Stack space="space.050">
                <Label labelFor="lotlens-unit-cost">Unit Recall Cost (USD / unit)</Label>
                <Textfield
                  id="lotlens-unit-cost"
                  value={unitCostInput}
                  onChange={(e) => setUnitCostInput(e.target.value)}
                />
              </Stack>
            </Box>
            <LoadingButton
              appearance="default"
              isLoading={isUpdatingCost}
              onClick={handleUpdateEconomics}
            >
              Recalculate Exposure
            </LoadingButton>
          </Inline>
        </Stack>
      </Box>

      {decisions.length > 0 && (
        <Box xcss={cardStyle}>
          <Stack space="space.150">
            <Heading size="small">
              Signed Decision Audit Trail ({decisions.length})
            </Heading>
            {decisions.map((dec) => (
              <Box key={dec.id} xcss={historyItemStyle}>
                <Stack space="space.075">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Lozenge appearance={decisionLozengeAppearance(dec.decision)} isBold>
                      {dec.label}
                    </Lozenge>
                    <Text size="small" color="color.text.subtlest">
                      {dec.decidedByName} · {(dec.decidedAt ?? '').slice(0, 16).replace('T', ' ')} UTC
                    </Text>
                  </Inline>
                  {dec.rationale && <Text size="small">{dec.rationale}</Text>}
                  <Text size="small" color="color.text.subtle">
                    Snapshot: {fmtNum(dec.metricsSnapshot?.confirmedBottles)} confirmed (
                    {fmtUsd(dec.metricsSnapshot?.confirmedRecallCostUsd)}) ·{' '}
                    {fmtNum(dec.metricsSnapshot?.uncertainBottles)} uncertain ·{' '}
                    {fmtNum(dec.metricsSnapshot?.clearedBottles)} cleared (
                    {fmtUsd(dec.metricsSnapshot?.alreadySavedCostUsd)} saved)
                    {dec.jiraCommentId ? ' · Posted to Jira' : ''}
                  </Text>
                </Stack>
              </Box>
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  );
};
