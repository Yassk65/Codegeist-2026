import React from 'react';
import {
  Box,
  Code,
  Heading,
  Icon,
  Inline,
  Link,
  Lozenge,
  Stack,
  Tag,
  Text,
  xcss,
} from '@forge/react';
import { GraphEdge, LotStatus, NodeEvaluation } from '../../types/graph';
import { fmtNum } from '../utils/format';

interface LineageGraphViewProps {
  rawLotEvaluations: NodeEvaluation[];
  runEvaluations: NodeEvaluation[];
  palletEvaluations: NodeEvaluation[];
  edges: GraphEdge[];
}

const columnBoxStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.150',
  minWidth: '240px',
  flexGrow: 1,
});

const confirmedNodeStyle = xcss({
  backgroundColor: 'color.background.danger',
  borderColor: 'color.border.danger',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

const uncertainNodeStyle = xcss({
  backgroundColor: 'color.background.warning',
  borderColor: 'color.border.warning',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

const clearedNodeStyle = xcss({
  backgroundColor: 'color.background.success',
  borderColor: 'color.border.success',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

const arrowColStyle = xcss({
  paddingBlock: 'space.400',
});

function nodeStyleByStatus(status: LotStatus) {
  if (status === 'CONFIRMED') {
    return confirmedNodeStyle;
  }
  if (status === 'UNCERTAIN') {
    return uncertainNodeStyle;
  }
  return clearedNodeStyle;
}

function statusLozenge(status: LotStatus): React.ReactElement {
  if (status === 'CONFIRMED') {
    return (
      <Lozenge appearance="removed" isBold>
        CONFIRMED
      </Lozenge>
    );
  }
  if (status === 'UNCERTAIN') {
    return (
      <Lozenge appearance="moved" isBold>
        UNCERTAIN
      </Lozenge>
    );
  }
  return (
    <Lozenge appearance="success" isBold>
      CLEARED
    </Lozenge>
  );
}

/**
 * Visual 3-stage Production DAG Flow Map built with native Forge UI Kit primitives:
 * Stage 1 (Supplier Raw Lots) -> Stage 2 (Live Confluence Production Runs) -> Stage 3 (Finished Pallets & Mixed Pallet Convergence).
 */
export const LineageGraphView: React.FC<LineageGraphViewProps> = ({
  rawLotEvaluations,
  runEvaluations,
  palletEvaluations,
  edges,
}) => {
  const outgoingEdgesByNode: Record<string, GraphEdge[]> = {};
  const incomingEdgesByNode: Record<string, GraphEdge[]> = {};

  for (const edge of edges) {
    if (!outgoingEdgesByNode[edge.from]) {
      outgoingEdgesByNode[edge.from] = [];
    }
    outgoingEdgesByNode[edge.from].push(edge);

    if (!incomingEdgesByNode[edge.to]) {
      incomingEdgesByNode[edge.to] = [];
    }
    incomingEdgesByNode[edge.to].push(edge);
  }

  return (
    <Stack space="space.150">
      <Text size="small" color="color.text.subtle">
        Precautionary tri-state propagation on the production DAG (CONFIRMED &gt; UNCERTAIN &gt; CLEARED).
        Mixed pallets turn CONFIRMED if any source run is defective and only clear when all source runs are verified clean.
      </Text>

      <Inline space="space.100" alignBlock="stretch" shouldWrap>
        <Box xcss={columnBoxStyle}>
          <Stack space="space.150">
            <Inline space="space.075" alignBlock="center">
              <Icon glyph="node" label="" size="small" color="color.icon.subtle" />
              <Heading size="xsmall">1. Supplier Raw Lots</Heading>
            </Inline>

            {rawLotEvaluations.map((ev) => (
              <Box key={ev.node.id} xcss={nodeStyleByStatus(ev.status)}>
                <Stack space="space.075">
                  <Inline spread="space-between" alignBlock="center">
                    <Code>{ev.node.code}</Code>
                    {statusLozenge(ev.status)}
                  </Inline>
                  <Text size="small" weight="semibold">
                    {ev.node.label}
                  </Text>
                </Stack>
              </Box>
            ))}
          </Stack>
        </Box>

        <Box xcss={arrowColStyle}>
          <Icon glyph="arrow-right" label="flows into" size="medium" color="color.icon.subtle" />
        </Box>

        <Box xcss={columnBoxStyle}>
          <Stack space="space.150">
            <Inline space="space.075" alignBlock="center">
              <Icon glyph="page" label="" size="small" color="color.icon.information" />
              <Heading size="xsmall">2. Production Runs (Confluence)</Heading>
            </Inline>

            {runEvaluations.map((ev) => {
              const outEdges = (outgoingEdgesByNode[ev.node.id] ?? []).filter(
                (e) => e.relation === 'PACKAGING_OUTPUT'
              );
              const pageUrl = ev.record?.pageUrl || ev.node.confluencePageUrl;
              return (
                <Box key={ev.node.id} xcss={nodeStyleByStatus(ev.status)}>
                  <Stack space="space.075">
                    <Inline spread="space-between" alignBlock="center" shouldWrap>
                      <Text size="small" weight="semibold">
                        {ev.node.code}
                      </Text>
                      {statusLozenge(ev.status)}
                    </Inline>
                    <Inline space="space.075" alignBlock="center" shouldWrap>
                      <Text size="small" color="color.text.subtle">
                        {ev.node.expectedFieldKey ?? 'Cap Lot'}:
                      </Text>
                      {ev.resolvedLotCode ? (
                        <Code>{ev.resolvedLotCode}</Code>
                      ) : (
                        <Lozenge appearance="moved">
                          {ev.record?.unclearLotText ? '[UNCLEAR]' : '[MISSING]'}
                        </Lozenge>
                      )}
                    </Inline>
                    <Text size="small" color="color.text.subtle">
                      Outputs:{' '}
                      {outEdges
                        .map((e) => `${e.to} (${fmtNum(e.quantity)} btl)`)
                        .join(' · ')}
                    </Text>
                    {pageUrl && (
                      <Link href={pageUrl} openNewTab>
                        Open Confluence Log (v{ev.record?.versionNumber ?? 1})
                      </Link>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        </Box>

        <Box xcss={arrowColStyle}>
          <Icon glyph="arrow-right" label="packs into" size="medium" color="color.icon.subtle" />
        </Box>

        <Box xcss={columnBoxStyle}>
          <Stack space="space.150">
            <Inline space="space.075" alignBlock="center">
              <Icon glyph="archive-box" label="" size="small" color="color.icon.subtle" />
              <Heading size="xsmall">3. Finished Pallets</Heading>
            </Inline>

            {palletEvaluations.map((ev) => {
              const inEdges = (incomingEdgesByNode[ev.node.id] ?? []).filter(
                (e) => e.relation === 'PACKAGING_OUTPUT'
              );
              return (
                <Box key={ev.node.id} xcss={nodeStyleByStatus(ev.status)}>
                  <Stack space="space.075">
                    <Inline spread="space-between" alignBlock="center" shouldWrap>
                      <Inline space="space.075" alignBlock="center">
                        <Text size="small" weight="semibold">
                          {ev.node.code}
                        </Text>
                        {ev.node.isMixedPallet && <Tag text="Mixed Pallet" color="purpleLight" />}
                      </Inline>
                      {statusLozenge(ev.status)}
                    </Inline>
                    <Text size="small" weight="semibold">
                      {fmtNum(ev.node.quantity)} bottles · {ev.node.urgency ?? 'LOW'}
                    </Text>
                    <Text size="small" color="color.text.subtle">
                      {ev.node.destination ?? 'Warehouse'}
                    </Text>
                    <Text size="small" color="color.text.subtlest">
                      Sources:{' '}
                      {inEdges
                        .map((e) => `${e.from} (${fmtNum(e.quantity)})`)
                        .join(' + ')}
                    </Text>
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        </Box>
      </Inline>
    </Stack>
  );
};
