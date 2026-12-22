import React, { useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Code,
  DynamicTable,
  Heading,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Tag,
  Text,
  xcss,
} from '@forge/react';
import {
  InvestigationResult,
  LotStatus,
  SimulationResult,
} from '../../types/graph';

interface WhatIfSimulatorProps {
  investigation: InvestigationResult;
}

interface SelectOption {
  label: string;
  value: string;
}

const panelStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.200',
});

const deltaCardStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.large',
  padding: 'space.150',
  minWidth: '150px',
  flexGrow: 1,
});

function renderStatus(status: LotStatus): React.ReactElement {
  if (status === 'CONFIRMED') {
    return <Lozenge appearance="removed">CONFIRMED</Lozenge>;
  }
  if (status === 'UNCERTAIN') {
    return <Lozenge appearance="moved">UNCERTAIN</Lozenge>;
  }
  return <Lozenge appearance="success">CLEARED</Lozenge>;
}

export const WhatIfSimulator: React.FC<WhatIfSimulatorProps> = ({ investigation }) => {
  const { rankedEvidence, defectiveLotCode, clearedLotCodes } = investigation;
  const defaultCleared = clearedLotCodes[0] ?? 'B16';

  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string>(
    rankedEvidence[0]?.evidenceId ?? ''
  );
  const [selectedLot, setSelectedLot] = useState<string>(defaultCleared);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (rankedEvidence.length === 0) {
    return (
      <SectionMessage
        appearance="information"
        title="Simulation contrefactuelle terminée"
      >
        <Text>
          Aucune preuve manquante ne subsiste sur cet incident : le graphe est déjà entièrement
          résolu à partir des registres Confluence réels.
        </Text>
      </SectionMessage>
    );
  }

  const evidenceOptions: SelectOption[] = rankedEvidence.map((ev) => ({
    label: `#${ev.rank} ${ev.nodeCode} (${ev.evidenceId}) — VOI ${ev.voiScore}`,
    value: ev.evidenceId,
  }));

  const effectiveEvidenceId =
    rankedEvidence.some((e) => e.evidenceId === selectedEvidenceId)
      ? selectedEvidenceId
      : rankedEvidence[0].evidenceId;

  const lotOptions: SelectOption[] = [
    {
      label: `${defaultCleared} — Lot bouchons conforme (scénario favorable)`,
      value: defaultCleared,
    },
    {
      label: `${defectiveLotCode} — Lot bouchons défectueux (scénario contamination)`,
      value: defectiveLotCode,
    },
  ];

  const handleSimulate = async (overrideLot?: string) => {
    const lotToTest = overrideLot ?? selectedLot;
    if (overrideLot) {
      setSelectedLot(overrideLot);
    }
    setIsSimulating(true);
    setErrorMsg(null);
    try {
      const raw = await invoke<SimulationResult>('simulateResolution', {
        issueKey: investigation.incidentIssueKey,
        evidenceId: effectiveEvidenceId,
        candidateLot: lotToTest,
      });
      const result = raw as SimulationResult;
      setSimulation(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSimulating(false);
    }
  };

  const transitionHead = {
    cells: [
      { key: 'code', content: 'Palette' },
      { key: 'qty', content: 'Volume' },
      { key: 'before', content: 'Statut actuel' },
      { key: 'after', content: 'Statut simulé' },
      { key: 'dest', content: 'Destination' },
    ],
  };

  const transitionRows = (simulation?.palletTransitions ?? []).map((t) => ({
    key: t.palletId,
    cells: [
      {
        key: t.code,
        content: (
          <Inline space="space.075" alignBlock="center">
            <Text weight="semibold">{t.code}</Text>
            {t.isMixedPallet && <Tag text="Mixte" color="purpleLight" />}
          </Inline>
        ),
      },
      {
        key: t.quantity,
        content: <Text>{t.quantity.toLocaleString('fr-FR')} btl</Text>,
      },
      {
        key: t.previousStatus,
        content: renderStatus(t.previousStatus),
      },
      {
        key: t.newStatus,
        content: renderStatus(t.newStatus),
      },
      {
        key: 'dest',
        content: (
          <Text size="small" color="color.text.subtle">
            {t.destination ?? '—'}
          </Text>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <Box xcss={panelStyle}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Heading size="small">Simulateur contrefactuel (What-If)</Heading>
            <Text size="small" color="color.text.subtle">
              Testez l’effet d’une réponse atelier (<Code>{defaultCleared}</Code> vs{' '}
              <Code>{defectiveLotCode}</Code>) sur le périmètre et la palette mixte avant
              toute modification des pages Confluence.
            </Text>
          </Stack>

          <Inline space="space.200" shouldWrap alignBlock="end">
            <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
              <Stack space="space.050">
                <Label labelFor="lotlens-sim-evidence">Preuve manquante à tester</Label>
                <Select
                  inputId="lotlens-sim-evidence"
                  options={evidenceOptions}
                  value={evidenceOptions.find((o) => o.value === effectiveEvidenceId)}
                  onChange={(opt: SelectOption | null) => {
                    if (opt?.value) {
                      setSelectedEvidenceId(opt.value);
                    }
                  }}
                />
              </Stack>
            </Box>

            <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
              <Stack space="space.050">
                <Label labelFor="lotlens-sim-lot">Hypothèse lot bouchons</Label>
                <Select
                  inputId="lotlens-sim-lot"
                  options={lotOptions}
                  value={lotOptions.find((o) => o.value === selectedLot)}
                  onChange={(opt: SelectOption | null) => {
                    if (opt?.value) {
                      setSelectedLot(opt.value);
                    }
                  }}
                />
              </Stack>
            </Box>
          </Inline>

          <Inline space="space.100" shouldWrap>
            <LoadingButton
              appearance="primary"
              isLoading={isSimulating}
              onClick={() => handleSimulate()}
            >
              Lancer la simulation
            </LoadingButton>
            <LoadingButton
              appearance="subtle"
              isLoading={isSimulating}
              onClick={() => handleSimulate(defaultCleared)}
            >
              Tester rapidement {defaultCleared} (Conforme)
            </LoadingButton>
            <LoadingButton
              appearance="subtle"
              isLoading={isSimulating}
              onClick={() => handleSimulate(defectiveLotCode)}
            >
              Tester rapidement {defectiveLotCode} (Défectueux)
            </LoadingButton>
          </Inline>
        </Stack>
      </Box>

      {errorMsg && (
        <SectionMessage appearance="error" title="Erreur de simulation">
          <Text>{errorMsg}</Text>
        </SectionMessage>
      )}

      {simulation && (
        <Stack space="space.150">
          <SectionMessage
            appearance={simulation.outcomeKind === 'CLEARED' ? 'success' : 'warning'}
            title={`Simulation pure : si ${simulation.nodeCode} = ${simulation.candidateLotCode}`}
          >
            <Text>{simulation.summaryText}</Text>
          </SectionMessage>

          <Inline space="space.150" shouldWrap>
            <Box xcss={deltaCardStyle}>
              <Stack space="space.050">
                <Text size="small" color="color.text.subtle">
                  Incertitude résolue
                </Text>
                <Heading size="small">
                  {simulation.resolvedBottles.toLocaleString('fr-FR')} btl
                </Heading>
                <Text size="small" color="color.text.subtlest">
                  Reste incertain : {simulation.simulatedMetrics.uncertainBottles.toLocaleString('fr-FR')} btl
                </Text>
              </Stack>
            </Box>

            <Box xcss={deltaCardStyle}>
              <Stack space="space.050">
                <Text size="small" color="color.text.subtle">
                  Δ Écartées du rappel
                </Text>
                <Heading size="small">
                  +{simulation.deltaClearedBottles.toLocaleString('fr-FR')} btl
                </Heading>
                <Text size="small" color="color.text.subtlest">
                  Économie : {simulation.avoidedRecallCostDeltaEur.toLocaleString('fr-FR')} €
                </Text>
              </Stack>
            </Box>

            <Box xcss={deltaCardStyle}>
              <Stack space="space.050">
                <Text size="small" color="color.text.subtle">
                  Δ Confirmées contaminées
                </Text>
                <Heading size="small">
                  +{simulation.deltaConfirmedBottles.toLocaleString('fr-FR')} btl
                </Heading>
                <Text size="small" color="color.text.subtlest">
                  Total confirmé : {simulation.simulatedMetrics.confirmedBottles.toLocaleString('fr-FR')} btl
                </Text>
              </Stack>
            </Box>
          </Inline>

          <Box xcss={panelStyle}>
            <Stack space="space.100">
              <Text weight="semibold" size="small">
                Transitions de palettes dans ce scénario
              </Text>
              <DynamicTable
                head={transitionHead}
                rows={transitionRows}
                emptyView={<Text>Aucune palette ne change de statut dans cette hypothèse.</Text>}
              />
            </Stack>
          </Box>

          {simulation.nextRankedEvidence.length > 0 && (
            <Box xcss={deltaCardStyle}>
              <Text size="small">
                Prochaine preuve prioritaire après ce scénario :{' '}
                <Code>{simulation.nextRankedEvidence[0].evidenceId}</Code> (
                {simulation.nextRankedEvidence[0].nodeCode}, nouveau score VOI ={' '}
                {simulation.nextRankedEvidence[0].voiScore}, résout en moyenne{' '}
                {simulation.nextRankedEvidence[0].expectedResolvedBottles.toLocaleString('fr-FR')} btl).
              </Text>
            </Box>
          )}
        </Stack>
      )}
    </Stack>
  );
};
