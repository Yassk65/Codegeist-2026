import React, { useEffect, useMemo, useState } from 'react';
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
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  TextArea,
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
import { parseBatchManifestCsv, SAMPLE_PHARMA_CSV } from '../../engine/csvManifest';
import { fmtNum } from '../utils/format';

interface CustomInvestigationBuilderProps {
  projects?: JiraProjectOption[];
  spaces: ConfluenceSpaceOption[];
  defaultProjectKey?: string;
  defaultSpaceId: string;
  existingIssueKey?: string;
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

const SAMPLE_BEVERAGE_CSV = [
  'run,pallet,quantity,destination,urgency,lot_value,operator',
  'RUN-L1-AM,PAL-01,3000,Chicago Retail Hub (36h),HIGH,B17,Marcus Vance',
  'RUN-L1-PM,PAL-02,2500,Miami Grocery Express (<4h),CRITICAL,[MISSING],Elena Rostova',
  'RUN-L1-PM,PAL-05,500,Atlanta Export Port (<8h),HIGH,[MISSING],Elena Rostova',
  'RUN-L2-AM,PAL-03,2500,Dallas Regional Warehouse,LOW,B16,David Chen',
  'RUN-L2-AM,PAL-05,500,Atlanta Export Port (<8h),HIGH,B16,David Chen',
  'RUN-L2-PM,PAL-04,2000,Denver Buffer Stock (72h),MEDIUM,[MISSING],Priya Patel',
  'RUN-L2-PM,PAL-05,1000,Atlanta Export Port (<8h),HIGH,[MISSING],Priya Patel',
].join('\n');

const SAMPLE_EV_BATTERY_CSV = [
  'run,pallet,quantity,destination,urgency,lot_value,operator',
  'CELL-SHIFT-1,PACK-A,400,Detroit Assembly Line (<4h),CRITICAL,EL-904,Hannah Brooks',
  'CELL-SHIFT-2,PACK-B,350,Austin Gigafactory (<4h),CRITICAL,[MISSING],Kenji Sato',
  'CELL-SHIFT-2,PACK-MIX,150,EU Export Container (<8h),HIGH,[MISSING],Kenji Sato',
  'CELL-SHIFT-3,PACK-C,450,Regional Service Stock,LOW,EL-903,Sofia Alverez',
  'CELL-SHIFT-3,PACK-MIX,150,EU Export Container (<8h),HIGH,EL-903,Sofia Alverez',
].join('\n');

const formBoxStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.xlarge',
  padding: 'space.250',
});

const subBoxStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.150',
});

export const CustomInvestigationBuilder: React.FC<CustomInvestigationBuilderProps> = ({
  projects = [],
  spaces,
  defaultProjectKey = '',
  defaultSpaceId,
  existingIssueKey,
  onCreated,
}) => {
  const [mode, setMode] = useState<'CSV_IMPORT' | 'LINK_EXISTING_PAGES' | 'GENERATE_LOGS'>(
    'CSV_IMPORT'
  );
  const [projectKey, setProjectKey] = useState(defaultProjectKey);
  const [spaceId, setSpaceId] = useState(defaultSpaceId);

  const [factoryName, setFactoryName] = useState('NordicBio Pharma — Plant #02 (Copenhagen)');
  const [productName, setProductName] = useState('Sterile Saline Vial 50mL');
  const [supplierName, setSupplierName] = useState('VialSeal Medical Ltd.');
  const [defectiveLotCode, setDefectiveLotCode] = useState('S42');
  const [cleanLotCode, setCleanLotCode] = useState('S41');
  const [fieldKey, setFieldKey] = useState('Seal Lot');
  const [unitCostStr, setUnitCostStr] = useState('3.50');
  const [unitsPerRunStr, setUnitsPerRunStr] = useState('3000');

  const [csvText, setCsvText] = useState<string>(SAMPLE_PHARMA_CSV);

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
        const data = raw as { pages?: ConfluencePageOption[] };
        const loaded = Array.isArray(data?.pages) ? data.pages : [];
        setSpacePages(loaded);
        setSelectedPageIds((prev) => prev.filter((id) => loaded.some((p) => p.id === id)));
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

  const csvPreview = useMemo(() => {
    if (mode !== 'CSV_IMPORT') {
      return null;
    }
    try {
      const parsed = parseBatchManifestCsv(csvText);
      return { ok: true as const, manifest: parsed };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [mode, csvText]);

  const unclearCsvRuns = csvPreview?.ok
    ? csvPreview.manifest.runs.filter((run) => run.isLotUnclear)
    : [];

  const applyIndustryPreset = (preset: 'PHARMA' | 'BEVERAGE' | 'EV') => {
    if (preset === 'PHARMA') {
      setFactoryName('NordicBio Pharma — Plant #02 (Copenhagen)');
      setProductName('Sterile Saline Vial 50mL');
      setSupplierName('VialSeal Medical Ltd.');
      setDefectiveLotCode('S42');
      setCleanLotCode('S41');
      setFieldKey('Seal Lot');
      setUnitCostStr('3.50');
      setCsvText(SAMPLE_PHARMA_CSV);
    } else if (preset === 'BEVERAGE') {
      setFactoryName('SunPeak Beverages — Plant #04 (Austin, TX)');
      setProductName('Organic Mango & Citrus Juice 1L');
      setSupplierName('ApexCap Packaging Inc.');
      setDefectiveLotCode('B17');
      setCleanLotCode('B16');
      setFieldKey('Cap Lot');
      setUnitCostStr('1.25');
      setCsvText(SAMPLE_BEVERAGE_CSV);
    } else {
      setFactoryName('VoltCore Mobility — Pack Plant #01 (Detroit, MI)');
      setProductName('EV Cell Module 48V');
      setSupplierName('ChemCathode Supply Co.');
      setDefectiveLotCode('EL-904');
      setCleanLotCode('EL-903');
      setFieldKey('Electrolyte Lot');
      setUnitCostStr('42.00');
      setCsvText(SAMPLE_EV_BATTERY_CSV);
    }
  };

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
    const unitsPerRun = Number.parseInt(unitsPerRunStr, 10);

    if (
      !factoryName.trim() ||
      !productName.trim() ||
      !defectiveLotCode.trim() ||
      !cleanLotCode.trim()
    ) {
      setErrorMsg('Please fill in Facility, Product, Defective Lot Code, and Clean Lot Code.');
      return;
    }
    if (!Number.isFinite(unitRecallCostUsd) || unitRecallCostUsd <= 0) {
      setErrorMsg('Unit recall cost must be a positive USD number (e.g., 3.50).');
      return;
    }
    if (mode === 'CSV_IMPORT' && (!csvPreview || !csvPreview.ok)) {
      setErrorMsg(
        csvPreview && !csvPreview.ok
          ? csvPreview.error
          : 'Please provide a valid ERP/MES CSV manifest.'
      );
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
        projectKey: existingIssueKey ? undefined : projectKey || undefined,
        existingIssueKey,
        spaceId,
        factoryName,
        productName,
        supplierName,
        defectiveLotCode,
        cleanLotCode,
        fieldKey: fieldKey.trim() || 'Cap Lot',
        unitRecallCostUsd,
        mode,
        csvManifest: mode === 'CSV_IMPORT' ? csvText : undefined,
        existingPageIds: mode === 'LINK_EXISTING_PAGES' ? selectedPageIds : undefined,
        unitsPerRun:
          mode === 'LINK_EXISTING_PAGES' && Number.isFinite(unitsPerRun) && unitsPerRun >= 100
            ? unitsPerRun
            : undefined,
      })) as {
        seed: SeedDemoResult;
        investigation: InvestigationResult;
        incidents: IncidentSummaryItem[];
      };

      showFlag({
        id: `lotlens-custom-${Date.now()}`,
        title: existingIssueKey
          ? `Lineage attached to ${res.seed.incidentIssueKey}`
          : `Investigation ${res.seed.incidentIssueKey} created`,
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
          <Heading size="medium">
            {existingIssueKey
              ? `Attach Production Lineage to ${existingIssueKey}`
              : 'New Quality Recall Investigation'}
          </Heading>
          <Text size="small" color="color.text.subtle">
            Import a real ERP/MES batch export (CSV from SAP, Odoo, Ignition, or Excel), link
            existing Confluence shift logs from your workspace, or generate structured shift
            records for any manufacturing, food &amp; beverage, pharma, or automotive recall.
          </Text>
        </Stack>

        <ButtonGroup label="Lineage ingestion mode">
          <Button
            appearance={mode === 'CSV_IMPORT' ? 'primary' : 'default'}
            onClick={() => setMode('CSV_IMPORT')}
          >
            Import ERP / MES CSV Manifest
          </Button>
          <Button
            appearance={mode === 'LINK_EXISTING_PAGES' ? 'primary' : 'default'}
            onClick={() => setMode('LINK_EXISTING_PAGES')}
          >
            Link Existing Confluence Pages (2–4)
          </Button>
          <Button
            appearance={mode === 'GENERATE_LOGS' ? 'primary' : 'default'}
            onClick={() => setMode('GENERATE_LOGS')}
          >
            Standard 4-Shift Template
          </Button>
        </ButtonGroup>

        {errorMsg && (
          <SectionMessage appearance="error" title="Validation error">
            <Text>{errorMsg}</Text>
          </SectionMessage>
        )}

        <Inline space="space.200" shouldWrap>
          {!existingIssueKey && (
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
          )}

          <Box xcss={xcss({ minWidth: '240px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-space">Confluence Space for Shift Logs</Label>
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

          <Box xcss={xcss({ minWidth: '220px', flexGrow: 1 })}>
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
          <Box xcss={xcss({ minWidth: '140px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-defect-lot">Defective Lot Code</Label>
              <Textfield
                id="custom-defect-lot"
                value={defectiveLotCode}
                onChange={(e) => setDefectiveLotCode(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '140px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-clean-lot">Certified Clean Lot(s), comma-separated</Label>
              <Textfield
                id="custom-clean-lot"
                value={cleanLotCode}
                onChange={(e) => setCleanLotCode(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '160px', flexGrow: 1 })}>
            <Stack space="space.050">
              <Label labelFor="custom-field-key">Confluence Field Label</Label>
              <Textfield
                id="custom-field-key"
                value={fieldKey}
                onChange={(e) => setFieldKey(e.target.value)}
              />
            </Stack>
          </Box>

          <Box xcss={xcss({ minWidth: '140px', flexGrow: 1 })}>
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

        {mode === 'CSV_IMPORT' && (
          <Box xcss={subBoxStyle}>
            <Stack space="space.150">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Text weight="semibold" size="small">
                  ERP / MES Production Genealogy CSV
                </Text>
                <Inline space="space.075" shouldWrap>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    onClick={() => applyIndustryPreset('PHARMA')}
                  >
                    Pharma Preset
                  </Button>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    onClick={() => applyIndustryPreset('BEVERAGE')}
                  >
                    Beverage Preset
                  </Button>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    onClick={() => applyIndustryPreset('EV')}
                  >
                    EV Battery Preset
                  </Button>
                </Inline>
              </Inline>

              <Text size="small" color="color.text.subtle">
                Columns: <Code>run,pallet,quantity,destination,urgency,lot_value,operator[,confluence_page_id]</Code>.
                Multiple rows targeting the same pallet code automatically model a mixed pallet.
                Runs without an existing page ID automatically create structured Confluence logs.
              </Text>

              <TextArea
                id="custom-csv-manifest"
                minimumRows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
              />

              {csvPreview && csvPreview.ok && unclearCsvRuns.length > 0 && (
                <SectionMessage appearance="warning" title="Conflicting lot values">
                  <Text size="small">
                    These runs do not name one single lot, so they will stay on hold until verified:{' '}
                    {unclearCsvRuns.map((run) => `${run.runCode} (${run.lotValue})`).join(', ')}.
                  </Text>
                </SectionMessage>
              )}

              {csvPreview && csvPreview.ok ? (
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance="success">Valid DAG Parsed</Lozenge>
                  <TagGroup>
                    <Tag text={`${csvPreview.manifest.runs.length} Runs`} color="blueLight" />
                    <Tag text={`${csvPreview.manifest.pallets.length} Pallets`} color="tealLight" />
                    <Tag
                      text={`${csvPreview.manifest.mixedPalletCount} Mixed Pallet(s)`}
                      color="purpleLight"
                    />
                    <Tag
                      text={`${fmtNum(csvPreview.manifest.totalUnits)} Total Units`}
                      color="greyLight"
                    />
                    <Tag
                      text={`${csvPreview.manifest.missingRunsCount} Missing Proof(s)`}
                      color="yellowLight"
                    />
                  </TagGroup>
                </Inline>
              ) : csvPreview && !csvPreview.ok ? (
                <SectionMessage appearance="warning" title="CSV format check">
                  <Text size="small">{csvPreview.error}</Text>
                </SectionMessage>
              ) : null}
            </Stack>
          </Box>
        )}

        {mode === 'LINK_EXISTING_PAGES' && (
          <Box xcss={subBoxStyle}>
            <Stack space="space.150">
              <Inline spread="space-between" alignBlock="end" shouldWrap>
                <Stack space="space.050">
                  <Text weight="semibold" size="small">
                    Select 2 to 4 existing Confluence pages as production runs ({selectedPageIds.length}/4 selected)
                  </Text>
                  <Text size="small" color="color.text.subtle">
                    LotLens parses the <Code>{fieldKey || 'Cap Lot'}</Code> row or line from each
                    selected page; pages without a lot code automatically enter VOI ranking.
                  </Text>
                </Stack>
                <Box xcss={xcss({ maxWidth: '190px' })}>
                  <Stack space="space.050">
                    <Label labelFor="custom-units-per-run">Units per Shift Run</Label>
                    <Textfield
                      id="custom-units-per-run"
                      value={unitsPerRunStr}
                      onChange={(e) => setUnitsPerRunStr(e.target.value)}
                    />
                  </Stack>
                </Box>
              </Inline>

              {isLoadingPages ? (
                <Inline space="space.100" alignBlock="center">
                  <Spinner size="small" />
                  <Text size="small">Loading Confluence pages from selected space…</Text>
                </Inline>
              ) : spacePages.length === 0 ? (
                <Text size="small" color="color.text.subtle">
                  No existing pages found in this Confluence space yet. Switch to &quot;Import ERP / MES CSV Manifest&quot; or create shift pages in Confluence first.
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
            isDisabled={(!existingIssueKey && projects.length === 0) || spaces.length === 0}
            onClick={handleSubmit}
          >
            {existingIssueKey
              ? mode === 'CSV_IMPORT'
                ? `Import CSV Lineage onto ${existingIssueKey}`
                : mode === 'LINK_EXISTING_PAGES'
                  ? `Link Selected Confluence Pages onto ${existingIssueKey}`
                  : `Generate 4 Shift Logs onto ${existingIssueKey}`
              : mode === 'CSV_IMPORT'
                ? 'Import ERP/MES CSV & Launch Investigation'
                : mode === 'LINK_EXISTING_PAGES'
                  ? 'Create Investigation from Selected Confluence Pages'
                  : 'Create Investigation & Generate 4 Shift Logs'}
          </LoadingButton>
        </Inline>
      </Stack>
    </Box>
  );
};
