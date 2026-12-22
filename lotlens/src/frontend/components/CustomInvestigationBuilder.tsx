import React, { useEffect, useState } from 'react';
import { invoke, showFlag } from '@forge/bridge';
import {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Code,
  Heading,
  Inline,
  Label,
  LoadingButton,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import {
  ConfluencePageOption,
  ConfluenceSpaceOption,
  IncidentSummaryItem,
  InvestigationResult,
  JiraProjectOption,
  SeedDemoResult,
} from '../../types/graph';

interface CustomInvestigationBuilderProps {
  projects: JiraProjectOption[];
  spaces: ConfluenceSpaceOption[];
  defaultProjectKey: string;
  defaultSpaceId: string;
  onCreated: (
    seed: SeedDemoResult,
    investigation: InvestigationResult,
    incidents: IncidentSummaryItem[]
  ) => void;
}

interface SelectOption {
  label: string;
  value: string;
}

const formBoxStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.250',
});

const pagePickerBoxStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

export const CustomInvestigationBuilder: React.FC<CustomInvestigationBuilderProps> = ({
  projects,
  spaces,
  defaultProjectKey,
  defaultSpaceId,
  onCreated,
}) => {
  const [mode, setMode] = useState<'GENERATE_LOGS' | 'LINK_EXISTING_PAGES'>('GENERATE_LOGS');
  const [projectKey, setProjectKey] = useState(defaultProjectKey);
  const [spaceId, setSpaceId] = useState(defaultSpaceId);

  const [factoryName, setFactoryName] = useState('NordicBio Pharma — Plant #02 (Copenhagen)');
  const [productName, setProductName] = useState('Sterile Saline Vial 50mL');
  const [supplierName, setSupplierName] = useState('VialSeal Medical Ltd.');
  const [defectiveLotCode, setDefectiveLotCode] = useState('S42');
  const [cleanLotCode, setCleanLotCode] = useState('S41');
  const [fieldKey, setFieldKey] = useState('Cap Lot');
  const [unitCostStr, setUnitCostStr] = useState('3.50');

  const [spacePages, setSpacePages] = useState<ConfluencePageOption[]>([]);
  const [isLoadingPages, setIsLoadingPages] = useState(false);
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);

  const [isCreating, setIsCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!projectKey && defaultProjectKey) {
      setProjectKey(defaultProjectKey);
    }
  }, [defaultProjectKey, projectKey]);

  useEffect(() => {
    if (!spaceId && defaultSpaceId) {
      setSpaceId(defaultSpaceId);
    }
  }, [defaultSpaceId, spaceId]);

  useEffect(() => {
    if (mode !== 'LINK_EXISTING_PAGES' || !spaceId) {
      return;
    }
    let cancelled = false;
    setIsLoadingPages(true);
    setErrorMsg(null);
    invoke<{ pages: ConfluencePageOption[] }>('listSpacePages', { spaceId })
      .then((raw) => {
        if (cancelled) {
          return;
        }
        const data = raw as { pages: ConfluencePageOption[] };
        setSpacePages(data.pages ?? []);
        setSelectedPageIds((prev) =>
          prev.filter((id) => (data.pages ?? []).some((p) => p.id === id))
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingPages(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [mode, spaceId]);

  const togglePageSelection = (pageId: string) => {
    setSelectedPageIds((prev) => {
      if (prev.includes(pageId)) {
        return prev.filter((id) => id !== pageId);
      }
      if (prev.length >= 4) {
        return prev;
      }
      return [...prev, pageId];
    });
  };

  const handleSubmit = async () => {
    const unitRecallCostUsd = Number.parseFloat(unitCostStr);
    if (!factoryName.trim() || !productName.trim() || !defectiveLotCode.trim() || !cleanLotCode.trim()) {
      setErrorMsg('Please fill in Facility, Product, Defective Lot Code, and Clean Lot Code.');
      return;
    }
    if (!Number.isFinite(unitRecallCostUsd) || unitRecallCostUsd <= 0) {
      setErrorMsg('Unit recall cost must be a positive USD number (e.g., 3.50).');
      return;
    }
    if (mode === 'LINK_EXISTING_PAGES' && selectedPageIds.length < 2) {
      setErrorMsg('Select between 2 and 4 existing Confluence pages to link into your custom DAG.');
      return;
    }

    setIsCreating(true);
    setErrorMsg(null);
    try {
      const res = (await invoke<{
        seed: SeedDemoResult;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      }>('createCustomInvestigation', {
        projectKey: projectKey || undefined,
        spaceId,
        factoryName,
        productName,
        supplierName,
        defectiveLotCode,
        cleanLotCode,
        fieldKey: fieldKey.trim() || 'Cap Lot',
        unitRecallCostUsd,
        mode,
        existingPageIds: mode === 'LINK_EXISTING_PAGES' ? selectedPageIds : undefined,
      })) as {
        seed: SeedDemoResult;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      };

      showFlag({
        id: `lotlens-custom-${Date.now()}`,
        title: `Custom investigation ${res.seed.incidentIssueKey} created`,
        description: `${res.investigation.factoryName} — Defective lot ${res.investigation.defectiveLotCode}.`,
        type: 'success',
        isAutoDismiss: true,
      });

      onCreated(res.seed, res.investigation, res.incidents);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCreating(false);
    }
  };

  const projectOptions: SelectOption[] = projects.map((p) => ({
    label: `${p.name} (${p.key})`,
    value: p.key,
  }));

  const spaceOptions: SelectOption[] = spaces.map((s) => ({
    label: `${s.name} (${s.key})`,
    value: s.id,
  }));

  return (
    <Box xcss={formBoxStyle}>
      <Stack space="space.200">
        <Stack space="space.050">
          <Heading size="medium">Custom Quality Investigation Builder</Heading>
          <Text size="small" color="color.text.subtle">
            Model any manufacturing, food &amp; beverage, pharma, or automotive batch recall in your own
            Jira project and Confluence space — either by generating structured logs or by linking
            existing real Confluence pages from your workspace.
          </Text>
        </Stack>

        <ButtonGroup label="Confluence source mode">
          <Button
            appearance={mode === 'GENERATE_LOGS' ? 'primary' : 'default'}
            onClick={() => setMode('GENERATE_LOGS')}
          >
            Generate Custom Confluence Logs (4 shifts)
          </Button>
          <Button
            appearance={mode === 'LINK_EXISTING_PAGES' ? 'primary' : 'default'}
            onClick={() => setMode('LINK_EXISTING_PAGES')}
          >
            Link Existing Real Confluence Pages (2–4 pages)
          </Button>
        </ButtonGroup>

        {errorMsg && (
          <SectionMessage appearance="error" title="Validation error">
            <Text>{errorMsg}</Text>
          </SectionMessage>
        )}

        <Inline space="space.200" shouldWrap>
          <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-project">Target Jira Project</Label>
              <Select
                inputId="custom-project"
                options={projectOptions}
                value={projectOptions.find((o) => o.value === projectKey)}
                onChange={(opt: SelectOption | null) => {
                  if (opt?.value) {
                    setProjectKey(opt.value);
                  }
                }}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-space">Target Confluence Space</Label>
              <Select
                inputId="custom-space"
                options={spaceOptions}
                value={spaceOptions.find((o) => o.value === spaceId)}
                onChange={(opt: SelectOption | null) => {
                  if (opt?.value) {
                    setSpaceId(opt.value);
                  }
                }}
              />
            </Stack>
          </Box>
        </Inline>

        <Inline space="space.200" shouldWrap>
          <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-factory">Facility / Plant Name</Label>
              <Textfield
                id="custom-factory"
                value={factoryName}
                onChange={(e) => setFactoryName(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-product">Product Name</Label>
              <Textfield
                id="custom-product"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '200px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-supplier">Supplier Name</Label>
              <Textfield
                id="custom-supplier"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
              />
            </Stack>
          </Box>
        </Inline>

        <Inline space="space.200" shouldWrap>
          <Box xcss={xcss({ minWidth: '150px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-defect-lot">Defective Lot Code</Label>
              <Textfield
                id="custom-defect-lot"
                value={defectiveLotCode}
                onChange={(e) => setDefectiveLotCode(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '150px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-clean-lot">Certified Clean Lot Code</Label>
              <Textfield
                id="custom-clean-lot"
                value={cleanLotCode}
                onChange={(e) => setCleanLotCode(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '170px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-field-key">Confluence Log Field Label</Label>
              <Textfield
                id="custom-field-key"
                value={fieldKey}
                onChange={(e) => setFieldKey(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '150px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-unit-cost">Unit Recall Cost (USD)</Label>
              <Textfield
                id="custom-unit-cost"
                value={unitCostStr}
                onChange={(e) => setUnitCostStr(e.target.value)}
              />
            </Stack>
          </Box>
        </Inline>

        {mode === 'LINK_EXISTING_PAGES' && (
          <Box xcss={pagePickerBoxStyle}>
            <Stack space="space.100">
              <Text weight="semibold" size="small">
                Select 2 to 4 existing Confluence pages as production runs ({selectedPageIds.length}/4 selected)
              </Text>
              <Text size="small" color="color.text.subtle">
                LotLens will read the <Code>{fieldKey || 'Cap Lot'}</Code> row or line from each selected
                page (any page without a valid lot code is treated as a missing proof with full VOI ranking).
              </Text>

              {isLoadingPages ? (
                <Inline space="space.100" alignBlock="center">
                  <Spinner size="small" />
                  <Text size="small">Loading Confluence pages from selected space…</Text>
                </Inline>
              ) : spacePages.length === 0 ? (
                <Text size="small" color="color.text.subtle">
                  No existing pages found in this Confluence space yet. Switch to "Generate Custom Confluence Logs" or create pages in Confluence first.
                </Text>
              ) : (
                <Stack space="space.075">
                  {spacePages.slice(0, 12).map((page) => {
                    const checked = selectedPageIds.includes(page.id);
                    return (
                      <Checkbox
                        key={page.id}
                        label={`${page.title} (v${page.versionNumber})`}
                        isChecked={checked}
                        isDisabled={!checked && selectedPageIds.length >= 4}
                        onChange={() => togglePageSelection(page.id)}
                      />
                    );
                  })}
                </Stack>
              )}
            </Stack>
          </Box>
        )}

        <Inline space="space.100">
          <LoadingButton
            appearance="primary"
            isLoading={isCreating}
            isDisabled={projects.length === 0 || spaces.length === 0}
            onClick={handleSubmit}
          >
            {mode === 'GENERATE_LOGS'
              ? 'Create Custom Investigation & Generate Logs'
              : 'Create Investigation from Selected Confluence Pages'}
          </LoadingButton>
        </Inline>
      </Stack>
    </Box>
  );
};
