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
      return { label: 'Confluence (fallback TWG)', appearance: 'inprogress' };
    case 'JIRA_FALLBACK':
      return { label: 'Jira (fallback TWG)', appearance: 'default' };
    default:
      return { label: 'Registre atelier', appearance: 'default' };
  }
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
        title="Aucune preuve manquante restante"
      >
        <Text>
          Tous les registres Confluence liés à cet incident sont complets et vérifiés.
          Le périmètre de rappel confirmé et les palettes écartées sont prêts pour la
          validation finale du Responsable Qualité.
        </Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="small">
          Preuves manquantes classées par Valeur de l’Information (VOI)
        </Heading>
        <Text size="small" color="color.text.subtle">
          LotLens simule chaque scénario contrefactuel pondéré par l’urgence d’expédition
          pour indiquer exactement quelle preuve chercher en premier.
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
                    {isTop ? `#1 PRIORITÉ` : `#${ev.rank}`}
                  </Lozenge>
                  <Heading size="small">
                    {ev.nodeCode} — {ev.fieldKey}
                  </Heading>
                  <Code>{ev.evidenceId}</Code>
                </Inline>

                <Inline space="space.100" alignBlock="center">
                  <Lozenge appearance={urgencyAppearance(ev.maxUrgency)}>
                    Urgence {ev.maxUrgency}
                  </Lozenge>
                  <Inline space="space.050" alignBlock="center">
                    <Text size="small" color="color.text.subtle">
                      VOI
                    </Text>
                    <Badge appearance="primary">{ev.voiScore}</Badge>
                  </Inline>
                </Inline>
              </Inline>

              <Text size="small" color="color.text.subtle">
                {ev.nodeLabel} · {ev.recommendationReason}
              </Text>

              <TagGroup>
                {ev.affectedPalletCodes.map((palletCode) => (
                  <Tag key={palletCode} text={`Palette ${palletCode}`} color="blueLight" />
                ))}
                {ev.touchesMixedPallet && (
                  <Tag text="Impacte palette mixte" color="purpleLight" />
                )}
                <Tag
                  text={`Jusqu’à ${ev.maxAvoidableRecallCostEur.toLocaleString('fr-FR')} € évitables`}
                  color="greenLight"
                />
              </TagGroup>

              <Box xcss={subPanelStyle}>
                <Stack space="space.075">
                  <Text size="small" weight="semibold">
                    Impact contrefactuel simulé
                  </Text>
                  {clearedBranch && (
                    <Text size="small">
                      • Si <Code>{clearedBranch.candidateLotCode}</Code> (conforme) :{' '}
                      {clearedBranch.newlyClearedBottles.toLocaleString('fr-FR')} btl écartées
                      du rappel ({clearedBranch.avoidedRecallCostEur.toLocaleString('fr-FR')} € sauvés).
                    </Text>
                  )}
                  {defectBranch && (
                    <Text size="small">
                      • Si <Code>{defectBranch.candidateLotCode}</Code> (défectueux) :{' '}
                      {defectBranch.newlyConfirmedBottles.toLocaleString('fr-FR')} btl confirmées
                      immédiatement ({defectBranch.resolvedBottles.toLocaleString('fr-FR')} btl
                      sortent de l’incertitude).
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
                          Détenteur probable de la preuve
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
                        Diagnostic Teamwork Graph : {ev.owner.twgFallbackReason}
                      </Text>
                    )}
                  </Stack>
                </Box>
              )}

              <Inline space="space.100" alignBlock="center" shouldWrap>
                {ev.verificationTask ? (
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance="success">Vérification demandée</Lozenge>
                    <Link href={ev.verificationTask.issueUrl} openNewTab>
                      Ouvrir ticket {ev.verificationTask.issueKey}
                    </Link>
                  </Inline>
                ) : (
                  <LoadingButton
                    appearance={isTop ? 'primary' : 'default'}
                    isLoading={isCreating}
                    onClick={() => onRequestProof(ev)}
                  >
                    Demander cette preuve (Créer ticket Jira)
                  </LoadingButton>
                )}

                {ev.confluencePageUrl && (
                  <LinkButton
                    appearance="subtle"
                    href={ev.confluencePageUrl}
                    target="_blank"
                  >
                    Éditer le registre Confluence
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
