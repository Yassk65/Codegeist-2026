import React, { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Code,
  Heading,
  Icon,
  Inline,
  Label,
  Link,
  LinkButton,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Tag,
  TagGroup,
  Text,
  Textfield,
  User,
  xcss,
} from '@forge/react';
import {
  OwnerSource,
  RankedMissingEvidence,
  UrgencyLevel,
} from '../../types/graph';
import { fmtNum, fmtUsd, safeNumber } from '../utils/format';

interface EvidenceRankListProps {
  rankedEvidence: RankedMissingEvidence[];
  defectiveLotCode?: string;
  cleanLotCode?: string;
  creatingForId: string | null;
  recordingForNodeId?: string | null;
  onRequestProof: (evidence: RankedMissingEvidence) => void;
  onRecordVerifiedProof?: (
    evidence: RankedMissingEvidence,
    verifiedLotCode: string,
    verificationNote: string
  ) => Promise<void>;
}

const topCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border.warning',
  borderStyle: 'solid',
  borderWidth: 'border.width.selected',
  borderRadius: 'radius.xlarge',
  padding: 'space.250',
});

const regularCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
});

const subPanelStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

const verifyFormStyle = xcss({
  backgroundColor: 'color.background.information',
  borderColor: 'color.border.information',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

function urgencyAppearance(level: UrgencyLevel): 'removed' | 'moved' | 'inprogress' | 'default' {
  switch (level) {
    case 'CRITICAL':
      return 'removed';
    case 'HIGH':
      return 'moved';
    case 'MEDIUM':
      return 'inprogress';
    default:
      return 'default';
  }
}

function ownerSourceLabel(source: OwnerSource): {
  label: string;
  appearance: 'new' | 'inprogress' | 'default';
} {
  switch (source) {
    case 'TEAMWORK_GRAPH':
      return { label: 'Teamwork Graph', appearance: 'new' };
    case 'CONFLUENCE_FALLBACK':
      return { label: 'Confluence (TWG Fallback)', appearance: 'inprogress' };
    case 'JIRA_FALLBACK':
      return { label: 'Jira (TWG Fallback)', appearance: 'default' };
    default:
      return { label: 'Shift Log Hint', appearance: 'default' };
  }
}

function taskStatusAppearance(status?: string): 'success' | 'inprogress' | 'default' {
  const norm = (status ?? '').toLowerCase();
  if (norm.includes('done') || norm.includes('closed') || norm.includes('resolved')) {
    return 'success';
  }
  if (norm.includes('progress') || norm.includes('review')) {
    return 'inprogress';
  }
  return 'default';
}

export const EvidenceRankList: React.FC<EvidenceRankListProps> = ({
  rankedEvidence,
  defectiveLotCode = 'B17',
  cleanLotCode = 'B16',
  creatingForId,
  recordingForNodeId,
  onRequestProof,
  onRecordVerifiedProof,
}) => {
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);
  const [lotInput, setLotInput] = useState<string>(cleanLotCode);
  const [noteInput, setNoteInput] = useState<string>('');

  if (rankedEvidence.length === 0) {
    return (
      <SectionMessage
        appearance="success"
        title="All production traceability proofs verified"
      >
        <Text>
          Every linked Confluence production log is complete. Confirmed recall pallets and cleared
          pallets are fully separated and ready for Quality Manager sign-off and official audit export.
        </Text>
      </SectionMessage>
    );
  }

  const openInlineVerify = (ev: RankedMissingEvidence) => {
    setExpandedNodeId(ev.nodeId);
    setLotInput(cleanLotCode);
    setNoteInput('');
  };

  const handleConfirmInlineVerify = async (ev: RankedMissingEvidence) => {
    if (!onRecordVerifiedProof || !lotInput.trim()) {
      return;
    }
    await onRecordVerifiedProof(ev, lotInput.trim(), noteInput.trim());
    setExpandedNodeId(null);
    setNoteInput('');
  };

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="small">
          Missing Proofs Ranked by Value of Information (VOI)
        </Heading>
        <Text size="small" color="color.text.subtle">
          LotLens simulates counterfactual lot outcomes weighted by shipping urgency to prioritize
          which missing shift log to verify first. Dispatch a Jira task, edit Confluence directly,
          or record a verified lot code inline to update Confluence and recalculate live.
        </Text>
      </Stack>

      {rankedEvidence.map((ev) => {
        const isTop = ev.rank === 1;
        const ownerBadge = ev.owner ? ownerSourceLabel(ev.owner.source) : null;
        const clearedBranch = ev.branches.find((b) => b.outcomeKind === 'CLEARED');
        const defectBranch = ev.branches.find((b) => b.outcomeKind === 'DEFECTIVE');
        const isCreating = creatingForId === ev.evidenceId;
        const isRecording = recordingForNodeId === ev.nodeId;
        const isVerifyOpen = expandedNodeId === ev.nodeId;

        return (
          <Box key={ev.evidenceId} xcss={isTop ? topCardStyle : regularCardStyle}>
            <Stack space="space.150">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance={isTop ? 'removed' : 'default'} isBold={isTop}>
                    {isTop ? '#1 TOP PRIORITY' : `#${ev.rank}`}
                  </Lozenge>
                  <Heading size="small">
                    {ev.nodeCode} — {ev.fieldKey}
                  </Heading>
                  <Code>{ev.evidenceId}</Code>
                </Inline>

                <Inline space="space.100" alignBlock="center">
                  <Lozenge appearance={urgencyAppearance(ev.maxUrgency)}>
                    {ev.maxUrgency} URGENCY
                  </Lozenge>
                  <Inline space="space.050" alignBlock="center">
                    <Text size="small" color="color.text.subtle">
                      VOI Score
                    </Text>
                    <Badge appearance="primary" max={false}>
                      {safeNumber(ev.voiScore)}
                    </Badge>
                  </Inline>
                </Inline>
              </Inline>

              <Text size="small" color="color.text.subtle">
                {ev.nodeLabel} · {ev.recommendationReason}
              </Text>

              <TagGroup>
                {ev.affectedPalletCodes.map((palletCode) => (
                  <Tag key={palletCode} text={`Pallet ${palletCode}`} color="blueLight" />
                ))}
                {ev.touchesMixedPallet && (
                  <Tag text="Impacts Mixed Pallet" color="purpleLight" />
                )}
                <Tag
                  text={`Up to ${fmtUsd(ev.maxAvoidableRecallCostUsd)} avoidable`}
                  color="greenLight"
                />
              </TagGroup>

              <Box xcss={subPanelStyle}>
                <Stack space="space.075">
                  <Text size="small" weight="semibold">
                    Counterfactual Resolution Preview
                  </Text>
                  {clearedBranch && (
                    <Text size="small">
                      • If <Code>{clearedBranch.candidateLotCode}</Code> (clean):{' '}
                      {fmtNum(clearedBranch.newlyClearedBottles)} units cleared from recall (
                      {fmtUsd(clearedBranch.avoidedRecallCostUsd)} saved).
                    </Text>
                  )}
                  {defectBranch && (
                    <Text size="small">
                      • If <Code>{defectBranch.candidateLotCode}</Code> (defective):{' '}
                      {fmtNum(defectBranch.newlyConfirmedBottles)} units immediately confirmed
                      contaminated ({fmtNum(defectBranch.resolvedBottles)} removed from uncertainty).
                    </Text>
                  )}
                </Stack>
              </Box>

              {ev.owner && (
                <Box xcss={subPanelStyle}>
                  <Stack space="space.075">
                    <Inline spread="space-between" alignBlock="center" shouldWrap>
                      <Inline space="space.100" alignBlock="center">
                        <Icon glyph="people-group" label="" size="small" color="color.icon.discovery" />
                        <Text size="small" weight="semibold">
                          Probable Proof Owner
                        </Text>
                      </Inline>
                      {ownerBadge && (
                        <Lozenge appearance={ownerBadge.appearance}>
                          {ownerBadge.label}
                        </Lozenge>
                      )}
                    </Inline>

                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      {ev.owner.accountId ? (
                        <User accountId={ev.owner.accountId} />
                      ) : (
                        <Text weight="semibold">{ev.owner.displayName}</Text>
                      )}
                      {ev.owner.role && (
                        <Text size="small" color="color.text.subtle">
                          ({ev.owner.role})
                        </Text>
                      )}
                    </Inline>

                    <Text size="small" color="color.text.subtle">
                      {ev.owner.rationale}
                    </Text>

                    {ev.owner.twgFallbackReason && (
                      <Text size="small" color="color.text.subtlest">
                        Teamwork Graph note: {ev.owner.twgFallbackReason}
                      </Text>
                    )}
                  </Stack>
                </Box>
              )}

              <Inline space="space.100" alignBlock="center" shouldWrap>
                {ev.verificationTask ? (
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Lozenge appearance={taskStatusAppearance(ev.verificationTask.status)}>
                      Jira: {ev.verificationTask.status ?? 'To Do'}
                    </Lozenge>
                    <Link href={ev.verificationTask.issueUrl} openNewTab>
                      Open {ev.verificationTask.issueKey} ({ev.verificationTask.assigneeName})
                    </Link>
                  </Inline>
                ) : (
                  <LoadingButton
                    appearance={isTop ? 'primary' : 'default'}
                    isLoading={isCreating}
                    onClick={() => onRequestProof(ev)}
                  >
                    Request Proof (Create Jira Ticket)
                  </LoadingButton>
                )}

                {onRecordVerifiedProof && ev.confluencePageId && (
                  <Button
                    appearance={isVerifyOpen ? 'primary' : 'default'}
                    onClick={() =>
                      isVerifyOpen ? setExpandedNodeId(null) : openInlineVerify(ev)
                    }
                  >
                    {isVerifyOpen ? 'Close Verification Form' : 'Record Verified Lot'}
                  </Button>
                )}

                {ev.confluencePageUrl && (
                  <LinkButton
                    appearance="subtle"
                    href={ev.confluencePageUrl}
                    target="_blank"
                  >
                    Edit Confluence Log
                  </LinkButton>
                )}
              </Inline>

              {isVerifyOpen && onRecordVerifiedProof && (
                <Box xcss={verifyFormStyle}>
                  <Stack space="space.150">
                    <Stack space="space.050">
                      <Text size="small" weight="semibold">
                        Record Shop-Floor Verification — Writes Directly to Confluence (v2 API)
                      </Text>
                      <Text size="small" color="color.text.subtle">
                        Updates <Code>{ev.fieldKey}</Code> on the linked Confluence shift log,
                        appends a timestamped verification note, increments the page version, and
                        recalculates the recall graph immediately.
                      </Text>
                    </Stack>

                    <Inline space="space.100" shouldWrap>
                      <Button
                        appearance={lotInput.toUpperCase() === cleanLotCode.toUpperCase() ? 'primary' : 'subtle'}
                        spacing="compact"
                        onClick={() => setLotInput(cleanLotCode)}
                      >
                        {cleanLotCode} (Certified Clean)
                      </Button>
                      <Button
                        appearance={lotInput.toUpperCase() === defectiveLotCode.toUpperCase() ? 'primary' : 'subtle'}
                        spacing="compact"
                        onClick={() => setLotInput(defectiveLotCode)}
                      >
                        {defectiveLotCode} (Defective Lot)
                      </Button>
                    </Inline>

                    <Inline space="space.150" shouldWrap alignBlock="end">
                      <Box xcss={xcss({ minWidth: '160px', maxWidth: '220px' })}>
                        <Stack space="space.050">
                          <Label labelFor={`verify-lot-${ev.nodeId}`}>Verified Lot Code</Label>
                          <Textfield
                            id={`verify-lot-${ev.nodeId}`}
                            value={lotInput}
                            onChange={(e) => setLotInput(e.target.value)}
                          />
                        </Stack>
                      </Box>

                      <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
                        <Stack space="space.050">
                          <Label labelFor={`verify-note-${ev.nodeId}`}>
                            Shop-Floor Verification Note (optional)
                          </Label>
                          <Textfield
                            id={`verify-note-${ev.nodeId}`}
                            placeholder="e.g., Confirmed via Line 1 physical binder & carton barcode photo"
                            value={noteInput}
                            onChange={(e) => setNoteInput(e.target.value)}
                          />
                        </Stack>
                      </Box>
                    </Inline>

                    <Inline space="space.100">
                      <LoadingButton
                        appearance="primary"
                        isLoading={isRecording}
                        isDisabled={!lotInput.trim()}
                        onClick={() => void handleConfirmInlineVerify(ev)}
                      >
                        Save to Confluence &amp; Re-analyze
                      </LoadingButton>
                      <Button appearance="subtle" onClick={() => setExpandedNodeId(null)}>
                        Cancel
                      </Button>
                    </Inline>
                  </Stack>
                </Box>
              )}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
};
