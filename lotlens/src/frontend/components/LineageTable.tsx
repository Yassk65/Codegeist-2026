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
  LotStatus,
  NodeEvaluation,
  UrgencyLevel,
} from '../../types/graph';

interface LineageTableProps {
  palletEvaluations: NodeEvaluation[];
  runEvaluations: NodeEvaluation[];
}

type StatusFilter = 'ALL' | LotStatus;
type ViewMode = 'PALLETS' | 'RUNS';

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
  palletEvaluations,
  runEvaluations,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('PALLETS');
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
      { key: 'code', content: 'Palette', isSortable: true },
      { key: 'status', content: 'Statut', isSortable: true },
      { key: 'qty', content: 'Volume', isSortable: true },
      { key: 'urgency', content: 'Urgence & Expédition' },
      { key: 'sources', content: 'Lots sources' },
      { key: 'reason', content: 'Justification traçabilité' },
    ],
  };

  const palletRows = filteredPallets.map((ev) => ({
    key: ev.node.id,
    cells: [
      {
        key: ev.node.code,
        content: (
          <Stack space="space.050">
            <Inline space="space.075" alignBlock="center">
              <Text weight="semibold">{ev.node.code}</Text>
              {ev.node.isMixedPallet && <Tag text="Mixte" color="purpleLight" />}
            </Inline>
          </Stack>
        ),
      },
      {
        key: ev.status,
        content: statusLozenge(ev.status),
      },
      {
        key: ev.node.quantity,
        content: <Text>{ev.node.quantity.toLocaleString('fr-FR')} btl</Text>,
      },
      {
        key: ev.node.urgency ?? 'LOW',
        content: (
          <Stack space="space.050">
            {urgencyLozenge(ev.node.urgency)}
            <Text size="small" color="color.text.subtle">
              {ev.node.destination ?? 'Entrepôt'}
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
      { key: 'code', content: 'Lot embouteillage', isSortable: true },
      { key: 'status', content: 'Statut', isSortable: true },
      { key: 'capLot', content: 'Champ Lot bouchons' },
      { key: 'qty', content: 'Volume', isSortable: true },
      { key: 'palettes', content: 'Palettes aval' },
      { key: 'confluence', content: 'Registre Confluence' },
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
            <Lozenge appearance="moved">[MANQUANT]</Lozenge>
          ),
        },
        {
          key: ev.node.quantity,
          content: <Text>{ev.node.quantity.toLocaleString('fr-FR')} btl</Text>,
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
                Ouvrir registre (v{ev.record?.versionNumber ?? 1})
              </Link>
              {ev.record?.operatorMention && (
                <Text size="small" color="color.text.subtlest">
                  {ev.record.operatorMention}
                </Text>
              )}
            </Stack>
          ) : (
            <Text size="small" color="color.text.subtlest">
              Non lié
            </Text>
          ),
        },
      ],
    };
  });

  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Heading size="small">Graphe de lignage : Lots & Palettes</Heading>

        <Inline space="space.150" shouldWrap alignBlock="center">
          <ButtonGroup label="Type de vue">
            <Button
              appearance={viewMode === 'PALLETS' ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setViewMode('PALLETS')}
            >
              Palettes ({palletEvaluations.length})
            </Button>
            <Button
              appearance={viewMode === 'RUNS' ? 'primary' : 'subtle'}
              spacing="compact"
              onClick={() => setViewMode('RUNS')}
            >
              Registres Confluence ({runEvaluations.length})
            </Button>
          </ButtonGroup>

          <ButtonGroup label="Filtre statut">
            {(['ALL', 'CONFIRMED', 'UNCERTAIN', 'CLEARED'] as StatusFilter[]).map((status) => (
              <Button
                key={status}
                appearance={statusFilter === status ? 'primary' : 'subtle'}
                spacing="compact"
                onClick={() => setStatusFilter(status)}
              >
                {status === 'ALL'
                  ? 'Tous'
                  : status === 'CONFIRMED'
                    ? 'Confirmés'
                    : status === 'UNCERTAIN'
                      ? 'Incertains'
                      : 'Écartés'}
              </Button>
            ))}
          </ButtonGroup>
        </Inline>
      </Inline>

      <Box xcss={tableOuterStyle}>
        {viewMode === 'PALLETS' ? (
          <DynamicTable
            head={palletHead}
            rows={palletRows}
            emptyView={
              <Stack space="space.100" alignInline="center">
                <Text>Aucune palette ne correspond au filtre sélectionné.</Text>
                <Button appearance="subtle" onClick={() => setStatusFilter('ALL')}>
                  Réinitialiser le filtre
                </Button>
              </Stack>
            }
          />
        ) : (
          <DynamicTable
            head={runHead}
            rows={runRows}
            emptyView={
              <Stack space="space.100" alignInline="center">
                <Text>Aucun registre Confluence ne correspond au filtre sélectionné.</Text>
                <Button appearance="subtle" onClick={() => setStatusFilter('ALL')}>
                  Réinitialiser le filtre
                </Button>
              </Stack>
            }
          />
        )}
      </Box>
    </Stack>
  );
};
