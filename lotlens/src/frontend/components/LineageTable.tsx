import React, { useState } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  Code,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  Stack,
  Tag,
  Text,
  xcss,
} from '@forge/react';
import {
  GraphEdge,
  LotStatus,
  NodeEvaluation,
  UrgencyLevel,
} from '../../types/graph';
import { LineageGraphView } from './LineageGraphView';
import { fmtNum, safeNumber } from '../utils/format';

interface LineageTableProps {
  rawLotEvaluations: NodeEvaluation[];
  palletEvaluations: NodeEvaluation[];
  runEvaluations: NodeEvaluation[];
  edges: GraphEdge[];
}

type StatusFilter = 'ALL' | LotStatus;
type ViewMode = 'DAG' | 'PALLETS' | 'RUNS';

const tableOuterStyle = xcss({
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.150',
});

function statusLozenge(status: LotStatus): React.ReactElement {
  switch (status) {
    case 'CONFIRMED':
      return (
        <Lozenge appearance="removed" isBold>
          CONFIRMED
        </Lozenge>
      );
    case 'UNCERTAIN':
      return (
        <Lozenge appearance="moved" isBold>
          UNCERTAIN
        </Lozenge>
      );
    case 'CLEARED':
      return (
        <Lozenge appearance="success" isBold>
          CLEARED
        </Lozenge>
      );
  }
}

function urgencyLozenge(level?: UrgencyLevel): React.ReactElement {
  const effective = level ?? 'LOW';
  const appearance =
    effective === 'CRITICAL'
      ? 'removed'
      : effective === 'HIGH'
        ? 'moved'
        : effective === 'MEDIUM'
          ? 'inprogress'
          : 'default';
  return <Lozenge appearance={appearance}>{effective}</Lozenge>;
}

export const LineageTable: React.FC<LineageTableProps> = ({
  rawLotEvaluations,
  palletEvaluations,
  runEvaluations,
  edges,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('DAG');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const filteredPallets =
    statusFilter === 'ALL'
      ? palletEvaluations
      : palletEvaluations.filter((p) => p.status === statusFilter);

  const filteredRuns =
    statusFilter === 'ALL'
      ? runEvaluations
      : runEvaluations.filter((r) => r.status === statusFilter);

  const palletHead = {
    cells: [
      { key: 'code', content: 'Pallet', isSortable: true },
      { key: 'status', content: 'Status', isSortable: true },
      { key: 'qty', content: 'Volume', isSortable: true },
      { key: 'urgency', content: 'Urgency & Dispatch' },
      { key: 'sources', content: 'Upstream Runs' },
      { key: 'reason', content: 'Traceability Rationale' },
    ],
  };

  const palletRows = filteredPallets.map((ev) => ({
    key: ev.node.id,
    cells: [
      {
        key: ev.node.code,
        content: (
          <Inline space="space.075" alignBlock="center">
            <Text weight="semibold">{ev.node.code}</Text>
            {ev.node.isMixedPallet && <Tag text="Mixed" color="purpleLight" />}
          </Inline>
        ),
      },
      {
        key: ev.status,
        content: statusLozenge(ev.status),
      },
      {
        key: safeNumber(ev.node.quantity),
        content: <Text>{fmtNum(ev.node.quantity)} btl</Text>,
      },
      {
        key: ev.node.urgency ?? 'LOW',
        content: (
          <Stack space="space.050">
            {urgencyLozenge(ev.node.urgency)}
            <Text size="small" color="color.text.subtle">
              {ev.node.destination ?? 'Warehouse'}
            </Text>
          </Stack>
        ),
      },
      {
        key: ev.upstreamIds.join(','),
        content: (
          <Inline space="space.050" shouldWrap>
            {ev.upstreamIds.map((uid) => (
              <Code key={uid}>{uid}</Code>
            ))}
          </Inline>
        ),
      },
      {
        key: 'reason',
        content: (
          <Text size="small" color="color.text.subtle">
            {ev.reasons.join(' ')}
          </Text>
        ),
      },
    ],
  }));

  const runHead = {
    cells: [
      { key: 'code', content: 'Production Run', isSortable: true },
      { key: 'status', content: 'Status', isSortable: true },
      { key: 'capLot', content: 'Parsed Lot Value' },
      { key: 'qty', content: 'Volume', isSortable: true },
      { key: 'palettes', content: 'Downstream Pallets' },
      { key: 'confluence', content: 'Confluence Production Log' },
    ],
  };

  const runRows = filteredRuns.map((ev) => {
    const pageUrl = ev.record?.pageUrl || ev.node.confluencePageUrl;
    return {
      key: ev.node.id,
      cells: [
        {
          key: ev.node.code,
          content: (
            <Stack space="space.050">
              <Text weight="semibold">{ev.node.code}</Text>
              <Text size="small" color="color.text.subtle">
                {ev.node.label}
              </Text>
            </Stack>
          ),
        },
        {
          key: ev.status,
          content: statusLozenge(ev.status),
        },
        {
          key: ev.resolvedLotCode ?? 'MISSING',
          content: ev.resolvedLotCode ? (
            <Code>{ev.resolvedLotCode}</Code>
          ) : (
            <Lozenge appearance="moved">
              {ev.record?.unclearLotText ? '[UNCLEAR]' : '[MISSING]'}
            </Lozenge>
          ),
        },
        {
          key: safeNumber(ev.node.quantity),
          content: <Text>{fmtNum(ev.node.quantity)} btl</Text>,
        },
        {
          key: ev.downstreamIds.join(','),
          content: (
            <Inline space="space.050" shouldWrap>
              {ev.downstreamIds.map((did) => (
                <Code key={did}>{did}</Code>
              ))}
            </Inline>
          ),
        },
        {
          key: 'page',
          content: pageUrl ? (
            <Stack space="space.050">
              <Link href={pageUrl} openNewTab>
                Open Confluence Log (v{ev.record?.versionNumber ?? 1})
              </Link>
              {ev.record?.operatorMention && (
                <Text size="small" color="color.text.subtlest">
                  {ev.record.operatorMention}
                </Text>
              )}
            </Stack>
          ) : (
            <Text size="small" color="color.text.subtlest">
              Not linked
            </Text>
          ),
        },
      ],
    };
  });

  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Heading size="small">Production Lineage Graph &amp; Records</Heading>

        <Inline space="space.150" shouldWrap alignBlock="center">
          <ButtonGroup label="Lineage view mode">
            <Button
              appearance={viewMode === 'DAG' ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setViewMode('DAG')}
            >
              Visual DAG Flow
            </Button>
            <Button
              appearance={viewMode === 'PALLETS' ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setViewMode('PALLETS')}
            >
              Pallets ({palletEvaluations.length})
            </Button>
            <Button
              appearance={viewMode === 'RUNS' ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setViewMode('RUNS')}
            >
              Confluence Logs ({runEvaluations.length})
            </Button>
          </ButtonGroup>

          {viewMode !== 'DAG' && (
            <ButtonGroup label="Status filter">
              {(['ALL', 'CONFIRMED', 'UNCERTAIN', 'CLEARED'] as StatusFilter[]).map((status) => (
                <Button
                  key={status}
                  appearance={statusFilter === status ? 'primary' : 'subtle'}
                  spacing="compact"
                  onClick={() => setStatusFilter(status)}
                >
                  {status === 'ALL'
                    ? 'All'
                    : status === 'CONFIRMED'
                      ? 'Confirmed'
                      : status === 'UNCERTAIN'
                        ? 'Uncertain'
                        : 'Cleared'}
                </Button>
              ))}
            </ButtonGroup>
          )}
        </Inline>
      </Inline>

      {viewMode === 'DAG' ? (
        <LineageGraphView
          rawLotEvaluations={rawLotEvaluations}
          runEvaluations={runEvaluations}
          palletEvaluations={palletEvaluations}
          edges={edges}
        />
      ) : (
        <Box xcss={tableOuterStyle}>
          {viewMode === 'PALLETS' ? (
            palletRows.length > 0 ? (
              <DynamicTable head={palletHead} rows={palletRows} />
            ) : (
              <Stack space="space.100" alignInline="center">
                <Text>No pallets match the selected status filter.</Text>
                {statusFilter !== 'ALL' && (
                  <Button appearance="subtle" onClick={() => setStatusFilter('ALL')}>
                    Reset status filter
                  </Button>
                )}
              </Stack>
            )
          ) : runRows.length > 0 ? (
            <DynamicTable head={runHead} rows={runRows} />
          ) : (
            <Stack space="space.100" alignInline="center">
              <Text>No Confluence production logs match the selected status filter.</Text>
              {statusFilter !== 'ALL' && (
                <Button appearance="subtle" onClick={() => setStatusFilter('ALL')}>
                  Reset status filter
                </Button>
              )}
            </Stack>
          )}
        </Box>
      )}
    </Stack>
  );
};
