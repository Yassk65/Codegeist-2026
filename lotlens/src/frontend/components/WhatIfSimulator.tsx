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

function fmtUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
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
        title="Counterfactual simulation complete"
      >
        <Text>
          No missing proofs remain on this incident — the entire production DAG is resolved
          from verified Confluence logs.
        </Text>
      </SectionMessage>
    );
  }

  const evidenceOptions: SelectOption[] = rankedEvidence.map((ev) => ({
    label: `#${ev.rank} ${ev.nodeCode} (${ev.evidenceId}) — VOI ${ev.voiScore.toLocaleString('en-US')}`,
    value: ev.evidenceId,
  }));

  const effectiveEvidenceId =
    rankedEvidence.some((e) => e.evidenceId === selectedEvidenceId)
      ? selectedEvidenceId
      : rankedEvidence[0].evidenceId;

  const lotOptions: SelectOption[] = [
    {
      label: `${defaultCleared} — Certified clean lot (favorable outcome)`,
      value: defaultCleared,
    },
    {
      label: `${defectiveLotCode} — Defective supplier lot (contamination outcome)`,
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
      setSimulation(raw as SimulationResult);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSimulating(false);
    }
  };

  const transitionHead = {
    cells: [
      { key: 'code', content: 'Pallet' },
      { key: 'qty', content: 'Volume' },
      { key: 'before', content: 'Current Status' },
      { key: 'after', content: 'Simulated Status' },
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
            {t.isMixedPallet && <Tag text="Mixed" color="purpleLight" />}
          </Inline>
        ),
      },
      {
        key: t.quantity,
        content: <Text>{t.quantity.toLocaleString('en-US')} btl</Text>,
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
            <Heading size="small">Counterfactual What-If Simulator</Heading>
            <Text size="small" color="color.text.subtle">
              Preview how a shop-floor confirmation (<Code>{defaultCleared}</Code> vs.{' '}
              <Code>{defectiveLotCode}</Code>) reshapes the recall scope and mixed pallets without
              modifying any Confluence page or Jira ticket.
            </Text>
          </Stack>

          <Inline space="space.200" shouldWrap alignBlock="end">
            <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
              <Stack space="space.050">
                <Label labelFor="lotlens-sim-evidence">Missing proof to simulate</Label>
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
                <Label labelFor="lotlens-sim-lot">Hypothetical supplier lot</Label>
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
              Run Simulation
            </LoadingButton>
            <LoadingButton
              appearance="subtle"
              isLoading={isSimulating}
              onClick={() => handleSimulate(defaultCleared)}
            >
              Quick Test: {defaultCleared} (Clean)
            </LoadingButton>
            <LoadingButton
              appearance="subtle"
              isLoading={isSimulating}
              onClick={() => handleSimulate(defectiveLotCode)}
            >
              Quick Test: {defectiveLotCode} (Defective)
            </LoadingButton>
          </Inline>
        </Stack>
      </Box>

      {errorMsg && (
        <SectionMessage appearance="error" title="Simulation error">
          <Text>{errorMsg}</Text>
        </SectionMessage>
      )}

      {simulation && (
        <Stack space="space.150">
          <SectionMessage
            appearance={simulation.outcomeKind === 'CLEARED' ? 'success' : 'warning'}
            title={`Read-only simulation: if ${simulation.nodeCode} = ${simulation.candidateLotCode}`}
          >
            <Text>{simulation.summaryText}</Text>
          </SectionMessage>

          <Inline space="space.150" shouldWrap>
            <Box xcss={deltaCardStyle}>
              <Stack space="space.050">
                <Text size="small" color="color.text.subtle">
                  Uncertainty Resolved
                </Text>
                <Heading size="small">
                  {simulation.resolvedBottles.toLocaleString('en-US')} btl
                </Heading>
                <Text size="small" color="color.text.subtlest">
                  Remaining uncertain: {simulation.simulatedMetrics.uncertainBottles.toLocaleString('en-US')} btl
                </Text>
              </Stack>
            </Box>

            <Box xcss={deltaCardStyle}>
              <Stack space="space.050">
                <Text size="small" color="color.text.subtle">
                  Δ Cleared from Recall
                </Text>
                <Heading size="small">
                  +{simulation.deltaClearedBottles.toLocaleString('en-US')} btl
                </Heading>
                <Text size="small" color="color.text.subtlest">
                  Recall savings: {fmtUsd(simulation.avoidedRecallCostDeltaUsd)}
                </Text>
              </Stack>
            </Box>

            <Box xcss={deltaCardStyle}>
              <Stack space="space.050">
                <Text size="small" color="color.text.subtle">
                  Δ Confirmed Contaminated
                </Text>
                <Heading size="small">
                  +{simulation.deltaConfirmedBottles.toLocaleString('en-US')} btl
                </Heading>
                <Text size="small" color="color.text.subtlest">
                  Total confirmed: {simulation.simulatedMetrics.confirmedBottles.toLocaleString('en-US')} btl
                </Text>
              </Stack>
            </Box>
          </Inline>

          <Box xcss={panelStyle}>
            <Stack space="space.100">
              <Text weight="semibold" size="small">
                Simulated Pallet Transitions
              </Text>
              {transitionRows.length > 0 ? (
                <DynamicTable head={transitionHead} rows={transitionRows} />
              ) : (
                <Text color="color.text.subtle">
                  No pallets change status under this hypothesis.
                </Text>
              )}
            </Stack>
          </Box>

          {simulation.nextRankedEvidence.length > 0 && (
            <Box xcss={deltaCardStyle}>
              <Text size="small">
                Dynamic next priority after this outcome:{' '}
                <Code>{simulation.nextRankedEvidence[0].evidenceId}</Code> (
                {simulation.nextRankedEvidence[0].nodeCode}, updated VOI ={' '}
                {simulation.nextRankedEvidence[0].voiScore.toLocaleString('en-US')}, expected{' '}
                {simulation.nextRankedEvidence[0].expectedResolvedBottles.toLocaleString('en-US')} btl
                resolved).
              </Text>
            </Box>
          )}
        </Stack>
      )}
    </Stack>
  );
};
