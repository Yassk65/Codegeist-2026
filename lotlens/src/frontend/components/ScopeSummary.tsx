import React from 'react';
import {
  Box,
  Code,
  Heading,
  HorizontalStackBarChart,
  Icon,
  Inline,
  Lozenge,
  SectionMessage,
  Stack,
  Tag,
  TagGroup,
  Text,
  xcss,
} from '@forge/react';
import { InvestigationResult } from '../../types/graph';

interface ScopeSummaryProps {
  investigation: InvestigationResult;
}

const kpiCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
  minWidth: '170px',
  flexGrow: 1,
});

const confirmedCardStyle = xcss({
  backgroundColor: 'color.background.danger',
  borderColor: 'color.border.danger',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
  minWidth: '170px',
  flexGrow: 1,
});

const uncertainCardStyle = xcss({
  backgroundColor: 'color.background.warning',
  borderColor: 'color.border.warning',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
  minWidth: '170px',
  flexGrow: 1,
});

const clearedCardStyle = xcss({
  backgroundColor: 'color.background.success',
  borderColor: 'color.border.success',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
  minWidth: '170px',
  flexGrow: 1,
});

const chartContainerStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
});

const twgCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border.discovery',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.150',
});

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export const ScopeSummary: React.FC<ScopeSummaryProps> = ({ investigation }) => {
  const { metrics, teamworkGraphContext } = investigation;

  const chartData = [
    {
      scope: 'Production Scope',
      status: 'Confirmed (Recall)',
      bottles: metrics.confirmedBottles,
    },
    {
      scope: 'Production Scope',
      status: 'Uncertain (Missing Proof)',
      bottles: metrics.uncertainBottles,
    },
    {
      scope: 'Production Scope',
      status: 'Cleared (Safe to Ship)',
      bottles: metrics.clearedBottles,
    },
  ];

  const semanticPalette = [
    { key: 'Confirmed (Recall)', value: 'color.chart.danger' as const },
    { key: 'Uncertain (Missing Proof)', value: 'color.chart.warning' as const },
    { key: 'Cleared (Safe to Ship)', value: 'color.chart.success' as const },
  ];

  return (
    <Stack space="space.200">
      <Inline space="space.150" shouldWrap alignBlock="stretch">
        <Box xcss={confirmedCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Confirmed
              </Text>
              <Lozenge appearance="removed">CONFIRMED</Lozenge>
            </Inline>
            <Heading size="medium">{formatNumber(metrics.confirmedBottles)} btl</Heading>
            <Text size="small" color="color.text.subtle">
              {metrics.confirmedPallets} pallet(s) · Recall cost: {formatUsd(metrics.confirmedRecallCostUsd)}
            </Text>
          </Stack>
        </Box>

        <Box xcss={uncertainCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Uncertain
              </Text>
              <Lozenge appearance="moved">UNCERTAIN</Lozenge>
            </Inline>
            <Heading size="medium">{formatNumber(metrics.uncertainBottles)} btl</Heading>
            <Text size="small" color="color.text.subtle">
              {metrics.uncertainPallets} pallet(s) · {metrics.uncertaintyRatioPct}% of total batch
            </Text>
          </Stack>
        </Box>

        <Box xcss={clearedCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Cleared
              </Text>
              <Lozenge appearance="success">CLEARED</Lozenge>
            </Inline>
            <Heading size="medium">{formatNumber(metrics.clearedBottles)} btl</Heading>
            <Text size="small" color="color.text.subtle">
              {metrics.clearedPallets} pallet(s) · Already saved: {formatUsd(metrics.alreadySavedCostUsd)}
            </Text>
          </Stack>
        </Box>

        <Box xcss={kpiCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Avoidable Exposure
              </Text>
              <Lozenge appearance="inprogress">
                {metrics.completeRecordsCount}/{metrics.totalRecordsCount} logs
              </Lozenge>
            </Inline>
            <Heading size="medium">{formatUsd(metrics.avoidableRecallCostUsd)}</Heading>
            <Text size="small" color="color.text.subtle">
              Blanket recall ({formatNumber(metrics.totalBottles)} btl): {formatUsd(metrics.blanketRecallCostUsd)}
            </Text>
          </Stack>
        </Box>
      </Inline>

      <Box xcss={chartContainerStyle}>
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Text weight="semibold" size="small">
              Recall Scope Breakdown ({formatNumber(metrics.totalBottles)} bottles — Defective Lot {investigation.defectiveLotCode})
            </Text>
            <Text size="small" color="color.text.subtlest">
              Unit recall cost: {formatUsd(investigation.unitRecallCostUsd)} / bottle
            </Text>
          </Inline>
          <HorizontalStackBarChart
            data={chartData}
            xAccessor="scope"
            yAccessor="bottles"
            colorAccessor="status"
            colorPalette={semanticPalette}
            height={145}
            showBorder={false}
          />
        </Stack>
      </Box>

      {teamworkGraphContext && teamworkGraphContext.queriesExecuted.length > 0 && (
        <Box xcss={twgCardStyle}>
          <Stack space="space.075">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.075" alignBlock="center">
                <Icon glyph="people-group" label="" size="small" color="color.icon.discovery" />
                <Text size="small" weight="semibold">
                  Atlassian Teamwork Graph — Live Cross-Product Context
                </Text>
              </Inline>
              <Lozenge appearance={teamworkGraphContext.liveGraphMatches > 0 ? 'new' : 'inprogress'}>
                {teamworkGraphContext.liveGraphMatches > 0
                  ? `${teamworkGraphContext.liveGraphMatches} Live Graph Match(es)`
                  : 'Queried + Fallback Active'}
              </Lozenge>
            </Inline>

            <TagGroup>
              {teamworkGraphContext.queriesExecuted.map((q) => (
                <Tag key={q} text={`GraphQL: ${q}`} color="purpleLight" />
              ))}
              {teamworkGraphContext.connectedTeam && (
                <Tag
                  text={`Team: ${teamworkGraphContext.connectedTeam.displayName} (${teamworkGraphContext.connectedTeam.memberCount})`}
                  color="blueLight"
                />
              )}
              {teamworkGraphContext.linkedJiraWorkItems.length > 0 && (
                <Tag
                  text={`Linked Jira Work Items: ${teamworkGraphContext.linkedJiraWorkItems.length}`}
                  color="tealLight"
                />
              )}
            </TagGroup>

            {teamworkGraphContext.linkedJiraWorkItems.length > 0 && (
              <Text size="small" color="color.text.subtle">
                Connected work items discovered via <Code>jiraWorkItemHierarchy</Code>:{' '}
                {teamworkGraphContext.linkedJiraWorkItems
                  .map((wi) => `${wi.key} (${wi.status ?? wi.relationship})`)
                  .join(', ')}
              </Text>
            )}
          </Stack>
        </Box>
      )}

      <SectionMessage
        appearance={metrics.missingEvidenceCount > 0 ? 'warning' : 'success'}
        title={
          metrics.missingEvidenceCount > 0
            ? `Human-in-the-loop Recall Control — ${metrics.missingEvidenceCount} missing proof(s)`
            : 'Traceability Complete — Ready for Quality Sign-Off'
        }
      >
        <Text>{investigation.humanDecisionNote}</Text>
      </SectionMessage>
    </Stack>
  );
};
