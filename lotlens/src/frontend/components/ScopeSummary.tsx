import React from 'react';
import {
  Box,
  Heading,
  HorizontalStackBarChart,
  Inline,
  Lozenge,
  SectionMessage,
  Stack,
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

function formatNumber(n: number): string {
  return n.toLocaleString('fr-FR');
}

function formatEur(amount: number): string {
  return `${amount.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
}

export const ScopeSummary: React.FC<ScopeSummaryProps> = ({ investigation }) => {
  const { metrics } = investigation;

  const chartData = [
    {
      scope: 'Production du jour',
      statut: 'Confirmées (rappel)',
      bouteilles: metrics.confirmedBottles,
    },
    {
      scope: 'Production du jour',
      statut: 'Incertaines (preuve manquante)',
      bouteilles: metrics.uncertainBottles,
    },
    {
      scope: 'Production du jour',
      statut: 'Écartées (conformes)',
      bouteilles: metrics.clearedBottles,
    },
  ];

  return (
    <Stack space="space.200">
      <Inline space="space.150" shouldWrap alignBlock="stretch">
        <Box xcss={confirmedCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Confirmées
              </Text>
              <Lozenge appearance="removed">CONFIRMED</Lozenge>
            </Inline>
            <Heading size="medium">{formatNumber(metrics.confirmedBottles)} btl</Heading>
            <Text size="small" color="color.text.subtle">
              {metrics.confirmedPallets} palette(s) · Coût rappel : {formatEur(metrics.confirmedRecallCostEur)}
            </Text>
          </Stack>
        </Box>

        <Box xcss={uncertainCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Incertaines
              </Text>
              <Lozenge appearance="moved">UNCERTAIN</Lozenge>
            </Inline>
            <Heading size="medium">{formatNumber(metrics.uncertainBottles)} btl</Heading>
            <Text size="small" color="color.text.subtle">
              {metrics.uncertainPallets} palette(s) · {metrics.uncertaintyRatioPct}% du lot total
            </Text>
          </Stack>
        </Box>

        <Box xcss={clearedCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Écartées
              </Text>
              <Lozenge appearance="success">CLEARED</Lozenge>
            </Inline>
            <Heading size="medium">{formatNumber(metrics.clearedBottles)} btl</Heading>
            <Text size="small" color="color.text.subtle">
              {metrics.clearedPallets} palette(s) · Déjà évité : {formatEur(metrics.alreadySavedCostEur)}
            </Text>
          </Stack>
        </Box>

        <Box xcss={kpiCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" weight="semibold" color="color.text.subtle">
                Coût évitable en jeu
              </Text>
              <Lozenge appearance="inprogress">
                {metrics.completeRecordsCount}/{metrics.totalRecordsCount} registres
              </Lozenge>
            </Inline>
            <Heading size="medium">{formatEur(metrics.avoidableRecallCostEur)}</Heading>
            <Text size="small" color="color.text.subtle">
              Rappel aveugle (12k btl) : {formatEur(metrics.blanketRecallCostEur)}
            </Text>
          </Stack>
        </Box>
      </Inline>

      <Box xcss={chartContainerStyle}>
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Text weight="semibold" size="small">
              Répartition du périmètre ({formatNumber(metrics.totalBottles)} bouteilles — lot suspect {investigation.defectiveLotCode})
            </Text>
            <Text size="small" color="color.text.subtlest">
              Unité de coût : {formatEur(investigation.unitRecallCostEur)} / bouteille
            </Text>
          </Inline>
          <HorizontalStackBarChart
            data={chartData}
            xAccessor="scope"
            yAccessor="bouteilles"
            colorAccessor="statut"
            height={145}
            showBorder={false}
          />
        </Stack>
      </Box>

      <SectionMessage
        appearance={metrics.missingEvidenceCount > 0 ? 'warning' : 'success'}
        title={
          metrics.missingEvidenceCount > 0
            ? `Décision de rappel sous contrôle humain — ${metrics.missingEvidenceCount} preuve(s) manquante(s)`
            : 'Traçabilité complète — prêt pour la décision Qualité'
        }
      >
        <Text>{investigation.humanDecisionNote}</Text>
      </SectionMessage>
    </Stack>
  );
};
