import React from 'react';
import {
  Badge,
  Box,
  Code,
  Heading,
  Icon,
  Inline,
  Link,
  LinkButton,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Tag,
  TagGroup,
  Text,
  User,
  xcss,
} from '@forge/react';
import {
  OwnerSource,
  RankedMissingEvidence,
  UrgencyLevel,
} from '../../types/graph';

interface EvidenceRankListProps {
  rankedEvidence: RankedMissingEvidence[];
  creatingForId: string | null;
  onRequestProof: (evidence: RankedMissingEvidence) => void;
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

function fmtUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export const EvidenceRankList: React.FC<EvidenceRankListProps> = ({
  rankedEvidence,
  creatingForId,
  onRequestProof,
}) => {
  if (rankedEvidence.length === 0) {
    return (
      <SectionMessage
        appearance="success"
        title="All production traceability proofs verified"
      >
        <Text>
          Every linked Confluence production log is complete. Confirmed recall pallets and cleared
          pallets are fully separated and ready for Quality Manager sign-off.
        </Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="small">
          Missing Proofs Ranked by Value of Information (VOI)
        </Heading>
        <Text size="small" color="color.text.subtle">
          LotLens simulates counterfactual lot outcomes weighted by shipping urgency to prove
          mathematically which missing record should be verified first.
        </Text>
      </Stack>

      {rankedEvidence.map((ev) => {
        const isTop = ev.rank === 1;
        const ownerBadge = ev.owner ? ownerSourceLabel(ev.owner.source) : null;
        const clearedBranch = ev.branches.find((b) => b.outcomeKind === 'CLEARED');
        const defectBranch = ev.branches.find((b) => b.outcomeKind === 'DEFECTIVE');
        const isCreating = creatingForId === ev.evidenceId;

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
                      {ev.voiScore}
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
                      {clearedBranch.newlyClearedBottles.toLocaleString('en-US')} bottles cleared
                      from recall ({fmtUsd(clearedBranch.avoidedRecallCostUsd)} saved).
                    </Text>
                  )}
                  {defectBranch && (
                    <Text size="small">
                      • If <Code>{defectBranch.candidateLotCode}</Code> (defective):{' '}
                      {defectBranch.newlyConfirmedBottles.toLocaleString('en-US')} bottles
                      immediately confirmed contaminated ({defectBranch.resolvedBottles.toLocaleString('en-US')}{' '}
                      btl removed from uncertainty).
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
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance="success">Verification Requested</Lozenge>
                    <Link href={ev.verificationTask.issueUrl} openNewTab>
                      Open Jira Ticket {ev.verificationTask.issueKey}
                    </Link>
                  </Inline>
                ) : (
                  <LoadingButton
                    appearance={isTop ? 'primary' : 'default'}
                    isLoading={isCreating}
                    onClick={() => onRequestProof(ev)}
                  >
                    Request This Proof (Create Jira Ticket)
                  </LoadingButton>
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
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
};
