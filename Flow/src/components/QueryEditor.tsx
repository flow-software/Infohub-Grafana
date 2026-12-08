import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2, QueryEditorProps } from '@grafana/data';
import {
  Button,
  Combobox,
  ComboboxOption,
  Icon,
  IconButton,
  InlineField,
  InlineSwitch,
  Input,
  MultiCombobox,
  RadioButtonGroup,
  Stack,
  useStyles2,
} from '@grafana/ui';

import type { BrowseKind, DataSource } from '../datasource';
import {
  AttributeValueOption,
  ContextEvent,
  EventAttributeRule,
  EventFormat,
  DepDirection,
  Calendar,
  FlowOptions,
  FlowQuery,
  itemKey,
  QueryItem,
  QueryType,
  SelectionContext,
  SelectionSummary,
} from '../types';
import { AttributeFilterField, dashboardVariables } from './AttributeFilterField';
import { ChartBrowser } from './ChartBrowser';
import { VariablePicker } from './VariablePicker';
import { MeasureIcon } from './MeasureIcon';
import { ModelBrowser } from './ModelBrowser';

type Props = QueryEditorProps<DataSource, FlowQuery, FlowOptions>;

export const LABEL_WIDTH = 16;

type TagValues = 'auto' | 'average' | 'raw';

const tagValueOptions: Array<{ label: string; value: TagValues; description: string }> = [
  { label: 'Auto', value: 'auto', description: 'Raw while they fit, else each interval’s minimum and maximum' },
  { label: 'Average', value: 'average', description: 'Raw while they fit, else each interval’s average' },
  { label: 'Raw', value: 'raw', description: 'Every stored value' },
];

const queryTypeOptions: Array<{ label: string; value: QueryType; description: string }> = [
  { label: 'Measures', value: 'measures', description: 'Pick metrics, measures and tags from the model or templates' },
  { label: 'Events', value: 'events', description: 'Event periods and their attributes, as a table or a timeline' },
  { label: 'Chart', value: 'chart', description: 'Show a Flow chart as a table, with its limits' },
  {
    label: 'Dependencies',
    value: 'dependencies',
    description: 'How measures are built from each other, as a node graph',
  },
];

/**
 * Legend presets. Each value is a pattern the backend expands; a pattern
 * typed by hand (or saved before the dropdown) shows as a custom value.
 */
const legendOptions: Array<ComboboxOption<string>> = [
  { label: 'Full path', value: '', description: 'Site/Area/Line 1/Production/Good Count' },
  {
    label: 'Full path and unit',
    value: '{{path}} ({{uom}})',
    description: 'Site/Area/Line 1/Production/Good Count (kg)',
  },
  { label: 'Folder and measure', value: '{{folder}} · {{measure}}', description: 'Site/Area/Line 1 · Good Count' },
  {
    label: 'Metric and measure',
    value: '{{metric}}.{{measure}}',
    description: 'Production.Good Count; the same on every template instance',
  },
  { label: 'Measure', value: '{{measure}}', description: 'Good Count; the same on every template instance' },
  {
    label: 'Measure and unit',
    value: '{{measure}} ({{uom}})',
    description: 'Good Count (kg); the same on every template instance',
  },
  { label: 'Folder', value: '{{folder}}', description: 'Site/Area/Line 1' },
];

export function QueryEditor(props: Props) {
  const { query, onChange, onRunQuery } = props;
  const queryType = query.queryType ?? 'measures';
  // An annotation query can only mark value comments (Measures) or event
  // periods (Events); a chart table or a dependency tree has no times to
  // mark, so those tabs are not offered there.
  const annotation = query.refId === ANNOTATION_REF_ID;
  const options = annotation
    ? queryTypeOptions.filter((o) => o.value === 'measures' || o.value === 'events')
    : queryTypeOptions;

  return (
    <Stack direction="column" gap={0.5}>
      <InlineField label="Query" labelWidth={LABEL_WIDTH}>
        <RadioButtonGroup
          options={options}
          value={queryType}
          onChange={(v) => {
            // Events and measures cannot be mixed, so crossing over clears the picks.
            const crossing = (v === 'events') !== (queryType === 'events');
            onChange({ ...query, queryType: v, ...(crossing ? { items: [] } : {}) });
            onRunQuery();
          }}
        />
      </InlineField>
      {queryType === 'chart' && <ChartQueryEditor {...props} />}
      {queryType === 'dependencies' && <DependenciesQueryEditor {...props} />}
      {queryType === 'measures' && <MeasuresQueryEditor {...props} />}
      {queryType === 'events' && <EventsQueryEditor {...props} />}
    </Stack>
  );
}

function ChartQueryEditor(props: Props) {
  const { datasource, query, onChange, onRunQuery } = props;
  const styles = useStyles2(getStyles);
  const [browsing, setBrowsing] = useState(false);
  const asMeasures = query.chartMode === 'measures';

  const update = (patch: Partial<FlowQuery>) => {
    onChange({ ...query, ...patch });
    onRunQuery();
  };

  // An event-based chart's measures are best read per period of its event:
  // start there when the chart uses one and no context is set yet.
  const pick = (patch: Partial<FlowQuery>) => {
    const next = { ...query, ...patch };
    if (next.chartMode !== 'measures' || !next.chartId || next.context) {
      update(patch);
      return;
    }
    datasource
      .getChartEvents(next.chartId)
      .then((events) => {
        const e = events[0];
        update(e ? { ...patch, context: 'event', eventId: e.id, eventLabel: e.name, timeAt: 'period' } : patch);
      })
      .catch(() => update(patch));
  };

  return (
    <>
      <InlineField
        label="Show"
        labelWidth={LABEL_WIDTH}
        tooltip="As configured: the chart as Flow lays it out (time-based tables and forms), with its sections, limit columns and colours. Measures: the measures in the chart, of any chart type, as series to show in any panel, with the options of the Measures tab; the chart's sections and layout are left out."
      >
        <RadioButtonGroup<'configured' | 'measures'>
          options={[
            { label: 'As configured', value: 'configured' },
            { label: 'Measures', value: 'measures' },
          ]}
          value={asMeasures ? 'measures' : 'configured'}
          onChange={(v) => pick({ chartMode: v === 'measures' ? 'measures' : undefined })}
        />
      </InlineField>
      <InlineField
        label="Chart"
        labelWidth={LABEL_WIDTH}
        grow
        tooltip={
          asMeasures
            ? 'Any Flow chart: its measures are read as series. Template measures in the chart come back as their instances.'
            : "A time-based Flow chart, such as a time-based table, shown as Flow lays it out for the periods in the dashboard's time range. Its measures, sections and limits come from the chart as it is set up in Flow. Values outside a limit are coloured with the limit's colours; values within it are green."
        }
      >
        <div className={styles.itemsRow}>
          <Button
            variant="secondary"
            icon="folder-open"
            className={styles.browseButton}
            onClick={() => setBrowsing(true)}
          >
            Choose chart
          </Button>
          <div className={styles.chips}>
            {query.chartId ? (
              <span className={styles.chip} title={`Chart ${query.chartId}`}>
                <Icon name="table" size="sm" />
                <span className={styles.chipLabel}>{query.chartLabel || `Chart ${query.chartId}`}</span>
              </span>
            ) : (
              <span className={styles.placeholder}>No chart selected</span>
            )}
          </div>
        </div>
      </InlineField>
      <InlineField
        label="Variable"
        labelWidth={LABEL_WIDTH}
        tooltip="A dashboard variable holding a chart id, such as a Charts variable of this data source: $chart. It replaces the chart chosen above, so one panel can show whichever chart the dashboard picks."
      >
        <Input
          id="query-editor-chart-variable"
          width={30}
          placeholder="$chart"
          defaultValue={query.chartVariable ?? ''}
          onBlur={(e) => update({ chartVariable: e.currentTarget.value.trim() || undefined })}
        />
      </InlineField>
      {browsing && (
        <ChartBrowser
          datasource={datasource}
          selectedId={query.chartId}
          anyType={asMeasures}
          onDismiss={() => setBrowsing(false)}
          onApply={(chart) => {
            setBrowsing(false);
            pick({ chartId: chart.id, chartLabel: chart.label });
          }}
        />
      )}
      {asMeasures && (query.chartId || query.chartVariable) && (
        <MeasuresQueryEditor
          {...props}
          chartItem={
            query.chartId
              ? { tree: 'model', type: 'chart', id: query.chartId, label: query.chartLabel || `Chart ${query.chartId}` }
              : undefined
          }
        />
      )}
    </>
  );
}

/**
 * Asks the backend which kinds of measures the items hold, so only the
 * options that apply are shown. A metric's measures are only known once
 * resolved. Undefined while unknown (loading or failed): show everything.
 */
function useSummary(datasource: DataSource, items: QueryItem[]): SelectionSummary | undefined {
  const key = items.map(itemKey).join(',');
  const [result, setResult] = useState<{ key: string; summary?: SelectionSummary }>();
  useEffect(() => {
    if (!key) {
      return;
    }
    let cancelled = false;
    datasource
      .getSummary(items)
      .then((summary) => !cancelled && setResult({ key, summary }))
      .catch(() => !cancelled && setResult({ key }));
    return () => {
      cancelled = true;
    };
    // items is represented by key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, key]);
  return result?.key === key ? result.summary : undefined;
}

function MeasuresQueryEditor({
  datasource,
  query,
  onChange,
  onRunQuery,
  chartItem,
}: Props & { chartItem?: QueryItem }) {
  const styles = useStyles2(getStyles);
  // A chart read as measures: its measures stand in for picked items.
  const ofChart = query.queryType === 'chart';
  const items = useMemo(
    () => (ofChart ? (chartItem ? [chartItem] : []) : (query.items ?? [])),
    [ofChart, chartItem, query.items]
  );
  const summary = useSummary(datasource, items);
  // Measures from a variable are unknown until the panel runs, so their
  // period options show too.
  const fromVariable = ofChart ? !chartItem : !!query.measureVariable;
  // Event context is offered when a measure has an event as context, or when
  // that is not known (measures from a variable, or the lookup failed), or
  // the query already uses it.
  const offerEventContext =
    fromVariable || !summary?.context || summary.context.eventMeasures > 0 || query.context === 'event';
  const showPeriods = (items.length > 0 && (!summary || summary.periodMeasures > 0)) || fromVariable;
  const showTags = items.length > 0 && (!summary || summary.tags > 0);
  const eventContext = query.context === 'event';

  const update = (patch: Partial<FlowQuery>) => {
    onChange({ ...query, ...patch });
    onRunQuery();
  };

  // A new query places period values at the period end. Grafana does not
  // always start a new panel's first query from getDefaultQuery, so a query
  // that is still empty (nothing picked, no variable) gets it here. Saved
  // queries without timeAt always have measures or a variable, and keep
  // meaning the period start.
  const fresh = !ofChart && query.timeAt === undefined && !query.items?.length && !query.measureVariable;
  useEffect(() => {
    if (fresh) {
      onChange({ ...query, timeAt: 'end' });
    }
    // Only when the query is (still) fresh; query and onChange change with every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh]);

  return (
    <>
      {!ofChart && (
        <ItemsPicker
          datasource={datasource}
          items={items}
          onChange={(next) => update({ items: next })}
          tooltip="Pick metrics and measures from the model or from templates. A metric returns all its measures; a template item returns every instance created from it."
        />
      )}
      {!ofChart && (
        <InlineField
          label="Variable"
          labelWidth={LABEL_WIDTH}
          tooltip="A dashboard variable holding measure ids, such as a Measures variable of this data source: $measure. Its measures are added to those picked above; with Multi-value or All, every selected one."
        >
          <VariablePicker
            id="query-editor-measure-variable"
            kind="measures"
            placeholder="$measure"
            value={query.measureVariable}
            onChange={(measureVariable) => update({ measureVariable })}
          />
        </InlineField>
      )}
      {ofChart && !!summary?.warnings?.length && (
        <InlineField label="Note" labelWidth={LABEL_WIDTH}>
          <span className={styles.hint}>{summary.warnings.join(' ')}</span>
        </InlineField>
      )}
      {(items.length > 0 || fromVariable) && (
        <AttributeFilterField
          datasource={datasource}
          label="Filter"
          labelWidth={LABEL_WIDTH}
          tooltip="Keep only measures whose model attribute has one of these values, e.g. Line = Line 1. Only the attributes and values of the selected measures are listed. Pick a template measure or a folder above and a $line variable here to get one dashboard for every line."
          attribute={query.attributeFilter}
          values={query.attributeValues}
          items={fromVariable ? [] : items}
          onChange={(attributeFilter, attributeValues) => update({ attributeFilter, attributeValues })}
        />
      )}
      {query.refId === ANNOTATION_REF_ID && (
        <InlineField label="Shown as" labelWidth={LABEL_WIDTH}>
          <span className={styles.hint}>
            The comments on these measures&apos; values are marked on the time series panels of this dashboard, with who
            wrote them and when.
          </span>
        </InlineField>
      )}

      {showPeriods && (
        <CollapsibleSection title="Period measures" count={summary?.periodMeasures}>
          {offerEventContext && (
            <InlineField
              label="Context"
              labelWidth={LABEL_WIDTH}
              tooltip="Calendar: a value per calendar period (hour, shift, day, ...). Event: a value per period of an event the measures have as context in Flow, such as a batch or a product run."
            >
              <RadioButtonGroup<'calendar' | 'event'>
                options={[
                  { label: 'Calendar', value: 'calendar' },
                  { label: 'Event', value: 'event' },
                ]}
                value={eventContext ? 'event' : 'calendar'}
                onChange={(v) =>
                  // Event periods are best drawn whole; calendar periods have no such option.
                  update(
                    v === 'event'
                      ? { context: 'event', timeAt: 'period', splitAttribute: undefined, splitValues: undefined }
                      : { context: undefined, timeAt: query.timeAt === 'period' ? 'end' : query.timeAt }
                  )
                }
              />
            </InlineField>
          )}
          {eventContext && <EventContextFields datasource={datasource} query={query} items={items} update={update} />}
          {eventContext && (
            <InlineField
              label="Event variable"
              labelWidth={LABEL_WIDTH}
              tooltip="A dashboard variable holding an event id, such as an Events variable of this data source: $event. Its event replaces the one picked above; with several selected, the first."
            >
              <Input
                id="query-editor-context-event-variable"
                width={30}
                placeholder="$event"
                defaultValue={query.eventVariable ?? ''}
                onBlur={(e) => update({ eventVariable: e.currentTarget.value.trim() || undefined })}
              />
            </InlineField>
          )}
          {!eventContext && (
            <CalendarField
              datasource={datasource}
              value={query.calendarId}
              context={fromVariable ? undefined : summary?.context}
              onChange={(calendarId) => update({ calendarId })}
              tooltip="Period measures (hourly, shift, daily, ...) are read in this calendar. Only the calendars the selected measures have as context in Flow are listed."
            />
          )}
          {!eventContext && offerEventContext && (
            <CalendarSplitFields datasource={datasource} query={query} items={items} update={update} />
          )}
          <InlineField
            label="Time at"
            labelWidth={LABEL_WIDTH}
            tooltip={
              eventContext
                ? "Whole period draws each value as a line from its event period's start to its end, with a gap until the next period, so you see when each period ran. Period start or end places the value at one of them; a running period has no end yet, so its value stays at the start."
                : "Place each period's value at the start or the end of the period."
            }
          >
            <RadioButtonGroup<'start' | 'end' | 'period'>
              options={[
                ...(eventContext ? [{ label: 'Whole period', value: 'period' as const }] : []),
                { label: 'Period start', value: 'start' },
                { label: 'Period end', value: 'end' },
              ]}
              value={!eventContext && query.timeAt === 'period' ? 'start' : (query.timeAt ?? 'start')}
              onChange={(v) => update({ timeAt: v })}
            />
          </InlineField>
        </CollapsibleSection>
      )}

      {showTags && (
        <CollapsibleSection title="Tags" count={summary?.tags}>
          <InlineField
            label="Values"
            labelWidth={LABEL_WIDTH}
            tooltip="How a tag with more values than the panel can show is drawn. Auto: each panel interval's minimum and maximum, so spikes and dips stay visible. Average: each interval's average, a smoother line. Raw: every stored value, which can be slow over long ranges. While the values fit the panel, Auto and Average draw them raw."
          >
            <RadioButtonGroup<TagValues>
              options={tagValueOptions}
              value={query.aggregation === 'raw' ? 'raw' : query.aggregation === 'average' ? 'average' : 'auto'}
              onChange={(v) => update({ aggregation: v === 'auto' ? undefined : v })}
            />
          </InlineField>
        </CollapsibleSection>
      )}

      {(items.length > 0 || fromVariable) && query.refId !== ANNOTATION_REF_ID && (
        <CollapsibleSection title="Display">
          <InlineField
            label="Legend"
            labelWidth={LABEL_WIDTH}
            tooltip="How each series is named. Pick a preset, or type your own pattern with {{path}}, {{folder}}, {{metric}}, {{measure}}, {{id}} and {{uom}}. Template instances share their metric and measure names, so keep the folder or path in the name to tell them apart."
          >
            <Combobox
              id="query-editor-legend"
              width={50}
              options={legendOptions}
              createCustomValue
              value={query.legend ?? ''}
              onChange={(o) => update({ legend: o?.value || undefined })}
            />
          </InlineField>
          <InlineField
            label="Quality"
            labelWidth={LABEL_WIDTH}
            tooltip="Quality field: add each value's quality (Good, Uncertain, Bad) as an extra field; leave off for alert rules. Bad quality as gaps: blank out values whose quality is not Good."
          >
            <Stack gap={1}>
              <InlineSwitch
                id="query-editor-include-quality"
                label="Quality field"
                showLabel
                value={!!query.includeQuality}
                onChange={(e) => update({ includeQuality: e.currentTarget.checked })}
              />
              <InlineSwitch
                id="query-editor-bad-as-null"
                label="Bad quality as gaps"
                showLabel
                value={!!query.badQualityAsNull}
                onChange={(e) => update({ badQualityAsNull: e.currentTarget.checked })}
              />
            </Stack>
          </InlineField>
          {showPeriods && (
            <InlineField
              label="Versions"
              labelWidth={LABEL_WIDTH}
              tooltip="Flow keeps every version of a period's value: the original, recalculations (updated) and manual entries; one is preferred. Version field: add each value's version number, its type and who entered it. Mark corrections: draw the preferred values as usual, and mark each period that has more than one version, listing them all, newest first. History table: every version of every period in one table, like Flow's History tab (use the Table panel). Calendar periods only; tags have no versions."
            >
              <Stack gap={1}>
                <InlineSwitch
                  id="query-editor-include-version"
                  label="Version field"
                  showLabel
                  value={!!query.includeVersion || query.versions === 'corrections'}
                  disabled={query.versions === 'corrections' || query.versions === 'history'}
                  onChange={(e) => update({ includeVersion: e.currentTarget.checked || undefined })}
                />
                <RadioButtonGroup<'preferred' | 'corrections' | 'history'>
                  options={[
                    { label: 'Preferred', value: 'preferred' },
                    { label: 'Mark corrections', value: 'corrections' },
                    { label: 'History table', value: 'history' },
                  ]}
                  disabledOptions={eventContext ? ['corrections', 'history'] : []}
                  value={query.versions ?? 'preferred'}
                  onChange={(v) => update({ versions: v === 'preferred' ? undefined : v })}
                />
              </Stack>
            </InlineField>
          )}
          <LimitsField datasource={datasource} query={query} items={items} update={update} />
        </CollapsibleSection>
      )}

      {(items.length > 0 || fromVariable) && query.refId !== ANNOTATION_REF_ID && (
        <AdvancedSection open={!!query.batch}>
          <BatchFields query={query} update={update} />
        </AdvancedSection>
      )}
    </>
  );
}

/**
 * A section of the editor under a heading that folds it away: open by
 * default, a click on the heading closes or reopens it.
 */
function CollapsibleSection({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  const styles = useStyles2(getStyles);
  const [shown, setShown] = useState(true);
  return (
    <>
      <button type="button" className={styles.sectionToggle} aria-expanded={shown} onClick={() => setShown(!shown)}>
        <Icon name={shown ? 'angle-down' : 'angle-right'} />
        {title}
        {count !== undefined && <span className={styles.groupCount}>{count}</span>}
      </button>
      {shown && children}
    </>
  );
}

/**
 * Options few queries need, at the end of the editor and collapsed until
 * opened; open from the start when one of them is in use.
 */
function AdvancedSection({ open, children }: { open: boolean; children: React.ReactNode }) {
  const styles = useStyles2(getStyles);
  const [shown, setShown] = useState(open);
  return (
    <>
      <button type="button" className={styles.sectionToggle} aria-expanded={shown} onClick={() => setShown(!shown)}>
        <Icon name={shown ? 'angle-down' : 'angle-right'} />
        Advanced
      </button>
      {shown && children}
    </>
  );
}

/** The Browse button and the chips of the picked metrics and measures, or events. */
export function ItemsPicker({
  datasource,
  items,
  onChange,
  tooltip,
  label = 'Measures',
  kind,
}: {
  datasource: DataSource;
  items: QueryItem[];
  onChange: (items: QueryItem[]) => void;
  tooltip: string;
  label?: string;
  kind?: BrowseKind;
}) {
  const styles = useStyles2(getStyles);
  const [browsing, setBrowsing] = useState(false);
  return (
    <>
      <InlineField label={label} labelWidth={LABEL_WIDTH} grow tooltip={tooltip}>
        <div className={styles.itemsRow}>
          <Button
            variant="secondary"
            icon="folder-open"
            className={styles.browseButton}
            onClick={() => setBrowsing(true)}
          >
            Browse
          </Button>
          <div className={styles.chips}>
            {items.length === 0 && <span className={styles.placeholder}>Nothing selected</span>}
            {items.map((it) => (
              <ItemChip key={itemKey(it)} item={it} onRemove={() => onChange(items.filter((x) => x !== it))} />
            ))}
          </div>
        </div>
      </InlineField>
      {browsing && (
        // Mounted only while open, so it starts from the query's current items each time.
        <ModelBrowser
          datasource={datasource}
          kind={kind}
          selected={items}
          onDismiss={() => setBrowsing(false)}
          onApply={(next) => {
            setBrowsing(false);
            onChange(next);
          }}
        />
      )}
    </>
  );
}

// Annotations are not offered here: an annotation query (dashboard settings)
// asks for that layout itself.
const eventFormatOptions: Array<{ label: string; value: EventFormat; description: string }> = [
  { label: 'Table', value: 'table', description: 'One row per event period, attribute cells in Flow colours' },
  { label: 'Timeline', value: 'timeline', description: 'A band per attribute for the State timeline panel' },
];

/** Grafana gives annotation queries this refId. */
const ANNOTATION_REF_ID = 'Anno';

function EventsQueryEditor({ datasource, query, onChange, onRunQuery }: Props) {
  const styles = useStyles2(getStyles);
  const items = useMemo(() => query.items ?? [], [query.items]);
  const update = (patch: Partial<FlowQuery>) => {
    onChange({ ...query, ...patch });
    onRunQuery();
  };
  return (
    <>
      <ItemsPicker
        datasource={datasource}
        items={items}
        label="Events"
        kind="events"
        onChange={(next) => update({ items: next })}
        tooltip="Pick events from the model or from templates. A template event returns the periods of every event created from it."
      />
      <InlineField
        label="Variable"
        labelWidth={LABEL_WIDTH}
        tooltip="A dashboard variable holding event ids, such as an Events variable of this data source: $event. Its events are added to those picked above; with Multi-value or All, every selected one."
      >
        <Input
          id="query-editor-event-variable"
          width={30}
          placeholder="$event"
          defaultValue={query.eventVariable ?? ''}
          onBlur={(e) => update({ eventVariable: e.currentTarget.value.trim() || undefined })}
        />
      </InlineField>
      {query.refId === ANNOTATION_REF_ID ? (
        <InlineField label="Shown as" labelWidth={LABEL_WIDTH}>
          <span className={styles.hint}>
            Each event period is shaded on the time series panels of this dashboard, titled with the event and labelled
            with its attributes.
          </span>
        </InlineField>
      ) : (
        <InlineField
          label="Format"
          labelWidth={LABEL_WIDTH}
          tooltip="Table: one row per event period with its start, end, duration and attributes, coloured as in Flow; use the Table panel. Timeline: a band per attribute; use the State timeline panel. To shade event periods on other panels, add an annotation query with this data source in the dashboard settings."
        >
          <RadioButtonGroup<EventFormat>
            options={eventFormatOptions}
            value={query.eventFormat === 'timeline' ? 'timeline' : 'table'}
            onChange={(v) => update({ eventFormat: v })}
          />
        </InlineField>
      )}
      {query.refId !== ANNOTATION_REF_ID && query.eventFormat !== 'timeline' && (
        <EventNumbersField
          datasource={datasource}
          items={items}
          value={query.eventNumbers}
          onChange={(eventNumbers) => update({ eventNumbers })}
        />
      )}
      {query.refId !== ANNOTATION_REF_ID && query.eventFormat !== 'timeline' && (
        <AdvancedSection open={!!(query.batch || query.golden)}>
          <GroupHeading title="Batch" />
          <InlineField
            label="Batch"
            labelWidth={LABEL_WIDTH}
            tooltip="Only this batch, a Periods (batches) variable such as $batch: one row with everything recorded for it. With Compare with, its golden batch(es) follow, one row each, so their attributes can be compared. The event comes from the batch, so none needs picking above. Grafana's Transpose transformation turns the rows into columns: one row per attribute, Batch and Golden side by side."
          >
            <VariablePicker
              id="query-editor-events-batch"
              kind="eventPeriods"
              placeholder="$batch"
              value={query.batch}
              onChange={(batch) => update({ batch })}
            />
          </InlineField>
          <InlineField
            label="Compare with"
            labelWidth={LABEL_WIDTH}
            tooltip="The golden batch or batches, such as $golden: a row each, named Golden (Golden 1, Golden 2, ... for several)."
          >
            <VariablePicker
              id="query-editor-events-golden"
              kind="eventPeriods"
              placeholder="$golden"
              value={query.golden}
              onChange={(golden) => update({ golden })}
            />
          </InlineField>
        </AdvancedSection>
      )}
    </>
  );
}

/**
 * Picks the event attributes the table returns as numbers. Flow keeps
 * attribute values as text; numbers can be plotted, e.g. on a time series
 * against each period's start.
 */
function EventNumbersField({
  datasource,
  items,
  value,
  onChange,
}: {
  datasource: DataSource;
  items: QueryItem[];
  value?: string[];
  onChange: (names: string[] | undefined) => void;
}) {
  const events = useMemo(() => items.filter((it) => it.type === 'event'), [items]);
  const key = events.map(itemKey).join(',');
  const [answer, setAnswer] = useState<{ key: string; names: string[] }>();
  useEffect(() => {
    if (!key) {
      return;
    }
    let cancelled = false;
    Promise.all(events.map((e) => datasource.getEventAttributes(e).catch(() => [] as string[])))
      .then((lists) => !cancelled && setAnswer({ key, names: Array.from(new Set(lists.flat())) }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // key stands for events, whose identity changes with every new query object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, key]);
  const options = useMemo<Array<ComboboxOption<string>>>(() => {
    const names = answer?.key === key ? answer.names : [];
    const opts: Array<ComboboxOption<string>> = [
      ...names.map((n) => ({ label: n, value: n })),
      ...dashboardVariables(),
    ];
    for (const v of value ?? []) {
      if (!opts.some((o) => o.value === v)) {
        opts.push({ label: v, value: v });
      }
    }
    return opts;
  }, [answer, key, value]);
  return (
    <InlineField
      label="Numbers"
      labelWidth={LABEL_WIDTH}
      tooltip="Event attributes to return as numbers instead of text, e.g. a measured value. Flow keeps attribute values as text; as numbers they can be plotted on a time series (against each period's start) or summed. A value that is not a number is left empty. Number columns are not coloured by Flow's value colours."
    >
      <MultiCombobox
        width={50}
        placeholder="None: all attributes are text"
        createCustomValue
        options={options}
        value={value ?? []}
        onChange={(opts) => onChange(opts.length ? opts.map((o) => o.value) : undefined)}
      />
    </InlineField>
  );
}

/**
 * Picks the event that period measures are read in, and optionally an
 * attribute to filter periods by or to split series on.
 */
function EventContextFields({
  datasource,
  query,
  items,
  update,
}: {
  datasource: DataSource;
  query: FlowQuery;
  items: QueryItem[];
  update: (patch: Partial<FlowQuery>) => void;
}) {
  // Answers are kept with the request they answer, so a stale one never shows.
  const [eventsAnswer, setEventsAnswer] = useState<{ key: string; list?: ContextEvent[]; error?: string }>();
  const [valuesAnswer, setValuesAnswer] = useState<{
    key: string;
    byAttribute: Record<string, AttributeValueOption[]>;
  }>();

  const modelItems = useMemo(() => items.filter((it) => it.tree === 'model'), [items]);
  const modelKey = modelItems.map(itemKey).join(',');
  useEffect(() => {
    if (!modelKey) {
      return;
    }
    let cancelled = false;
    datasource
      .getContextEvents(modelItems)
      .then((list) => !cancelled && setEventsAnswer({ key: modelKey, list }))
      .catch(
        (err) =>
          !cancelled &&
          setEventsAnswer({ key: modelKey, error: err?.data?.message ?? err?.message ?? 'Could not load events' })
      );
    return () => {
      cancelled = true;
    };
    // modelKey stands for modelItems, whose identity changes with every new query object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, modelKey]);
  const answered = eventsAnswer?.key === modelKey ? eventsAnswer : undefined;
  const events = useMemo<ContextEvent[] | undefined>(() => (!modelKey ? [] : answered?.list), [modelKey, answered]);
  const error = answered?.error;

  const event = events?.find((e) => e.id === query.eventId);
  const attributes = event?.attributes ?? [];
  // The attribute rows: eventAttribute first, then eventAttributes.
  const rules = useMemo(() => eventRulesOf(query), [query]);
  const setRules = (next: EventAttributeRule[]) => update(eventRulesPatch(next));

  // Values seen recently, per attribute in use, kept with the event they belong to.
  const usedKey = rules.map((r) => r.attribute).join('\u0000');
  useEffect(() => {
    const eventId = query.eventId;
    const names = usedKey ? usedKey.split('\u0000') : [];
    if (!eventId || names.length === 0) {
      return;
    }
    let cancelled = false;
    Promise.all(names.map((a) => datasource.getEventValues(eventId, a).catch(() => [] as AttributeValueOption[])))
      .then((lists) => {
        if (cancelled) {
          return;
        }
        const byAttribute: Record<string, AttributeValueOption[]> = {};
        names.forEach((a, i) => (byAttribute[a] = lists[i]));
        setValuesAnswer({ key: `${eventId}:${usedKey}`, byAttribute });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [datasource, query.eventId, usedKey]);
  const valuesOf = (attribute: string, picked: string[] | undefined): Array<ComboboxOption<string>> => {
    const list = valuesAnswer?.key === `${query.eventId}:${usedKey}` ? (valuesAnswer.byAttribute[attribute] ?? []) : [];
    const opts: Array<ComboboxOption<string>> = list.map((v) => ({ label: v.value, value: v.value }));
    for (const v of picked ?? []) {
      if (!opts.some((o) => o.value === v)) {
        opts.push({ label: v, value: v });
      }
    }
    return opts;
  };

  const eventOptions = useMemo<Array<ComboboxOption<number>>>(() => {
    const opts = (events ?? []).map((e) => ({
      label: e.name,
      value: e.id,
      description: `Context of ${e.measures} of the selected measures`,
    }));
    // Keep a saved event visible before the list loads, or when it is no longer context.
    if (query.eventId && !opts.some((o) => o.value === query.eventId)) {
      opts.unshift({ label: query.eventLabel ?? `Event ${query.eventId}`, value: query.eventId, description: '' });
    }
    return opts;
  }, [events, query.eventId, query.eventLabel]);

  const noEvents = events !== undefined && events.length === 0 && !error && modelItems.length > 0;
  const templateOnly = items.length > 0 && modelItems.length === 0;
  let problem = error;
  if (!problem && templateOnly) {
    problem = 'Event context reads model measures only; each template instance has its own event';
  } else if (!problem && noEvents) {
    problem = 'None of the selected measures has an event as context in Flow';
  }
  return (
    <>
      <InlineField
        label="Event"
        labelWidth={LABEL_WIDTH}
        invalid={!!problem}
        error={problem}
        tooltip="The event whose periods the measures are read in. Listed: events the selected model measures have as context in Flow, most shared first."
      >
        <Combobox
          id="query-editor-event"
          width={40}
          options={eventOptions}
          value={query.eventId ?? null}
          placeholder={events === undefined && !error ? 'Loading events...' : 'Pick an event'}
          onChange={(o) =>
            update({
              eventId: o?.value,
              eventLabel: o?.label,
              eventAttribute: undefined,
              eventValues: undefined,
              eventSplit: undefined,
              eventAttributes: undefined,
            })
          }
        />
      </InlineField>
      {query.eventId !== undefined && attributes.length > 0 && (
        <InlineField
          label="Attributes"
          labelWidth={LABEL_WIDTH}
          tooltip="Keep only periods whose attribute has one of the picked values, and/or give each value its own series. With several attributes, periods must match every one, and Series per value on more than one gives a series per combination (e.g. Silo 1 · Recipe A). The values listed are those seen in the last 90 days; others can be typed."
        >
          <Stack direction="column" gap={1}>
            {[...rules, undefined].map((rule, i) => {
              // Each attribute once: a row offers those no other row uses.
              const taken = rules.filter((_, j) => j !== i).map((r) => r.attribute);
              const options = attributes.filter((a) => !taken.includes(a)).map((a) => ({ label: a, value: a }));
              if (rule === undefined) {
                // The empty row that adds one; hidden once every attribute is used.
                return options.length === 0 ? null : (
                  <Combobox
                    key="add"
                    id={`query-editor-event-attribute-${i}`}
                    width={20}
                    placeholder={i === 0 ? 'None' : 'Add attribute'}
                    options={options}
                    value={null}
                    onChange={(o) => o && setRules([...rules, { attribute: o.value }])}
                  />
                );
              }
              const change = (patch: Partial<EventAttributeRule>) =>
                setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
              return (
                <Stack key={rule.attribute} gap={1} wrap="wrap" alignItems="center">
                  <Combobox
                    id={`query-editor-event-attribute-${i}`}
                    width={20}
                    options={[
                      { label: rule.attribute, value: rule.attribute },
                      ...options.filter((o) => o.value !== rule.attribute),
                    ]}
                    value={rule.attribute}
                    onChange={(o) => o && change({ attribute: o.value, values: undefined })}
                  />
                  <MultiCombobox
                    id={`query-editor-event-values-${i}`}
                    width={40}
                    placeholder="All values"
                    createCustomValue
                    options={valuesOf(rule.attribute, rule.values)}
                    value={rule.values ?? []}
                    onChange={(opts) => change({ values: opts.length ? opts.map((o) => o.value) : undefined })}
                  />
                  <InlineSwitch
                    id={`query-editor-event-split-${i}`}
                    label="Series per value"
                    showLabel
                    value={!!rule.split}
                    onChange={(e) => change({ split: e.currentTarget.checked || undefined })}
                  />
                  <IconButton
                    name="times"
                    tooltip={`Remove ${rule.attribute}`}
                    onClick={() => setRules(rules.filter((_, j) => j !== i))}
                  />
                </Stack>
              );
            })}
          </Stack>
        </InlineField>
      )}
    </>
  );
}

/** The event attribute rows of a query: eventAttribute first, then eventAttributes. */
export function eventRulesOf(query: FlowQuery): EventAttributeRule[] {
  const rules: EventAttributeRule[] = [];
  if (query.eventAttribute) {
    rules.push({ attribute: query.eventAttribute, values: query.eventValues, split: query.eventSplit });
  }
  for (const r of query.eventAttributes ?? []) {
    if (r.attribute) {
      rules.push(r);
    }
  }
  return rules;
}

/**
 * Writes rows back: the first into eventAttribute (as saved before, so older
 * versions of the plugin still read it), the rest into eventAttributes.
 */
export function eventRulesPatch(rules: EventAttributeRule[]): Partial<FlowQuery> {
  const [first, ...rest] = rules;
  return {
    eventAttribute: first?.attribute,
    eventValues: first?.values,
    eventSplit: first?.split,
    eventAttributes: rest.length ? rest : undefined,
  };
}

function CalendarSplitFields({
  datasource,
  query,
  items,
  update,
}: {
  datasource: DataSource;
  query: FlowQuery;
  items: QueryItem[];
  update: (patch: Partial<FlowQuery>) => void;
}) {
  const [eventsAnswer, setEventsAnswer] = useState<{ key: string; list: ContextEvent[] }>();
  const [valuesAnswer, setValuesAnswer] = useState<{ key: string; list: string[] }>();

  const modelItems = useMemo(() => items.filter((it) => it.tree === 'model'), [items]);
  const modelKey = modelItems.map(itemKey).join(',');
  useEffect(() => {
    if (!modelKey) {
      return;
    }
    let cancelled = false;
    datasource
      .getContextEvents(modelItems)
      .then((list) => !cancelled && setEventsAnswer({ key: modelKey, list }))
      .catch(() => !cancelled && setEventsAnswer({ key: modelKey, list: [] }));
    return () => {
      cancelled = true;
    };
    // modelKey stands for modelItems, whose identity changes with every new query object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, modelKey]);
  const events = useMemo(() => (eventsAnswer?.key === modelKey ? eventsAnswer.list : []), [eventsAnswer, modelKey]);

  const attributes = useMemo(() => {
    const names: string[] = [];
    for (const e of events) {
      for (const a of e.attributes ?? []) {
        if (!names.includes(a)) {
          names.push(a);
        }
      }
    }
    return names;
  }, [events]);

  // Values seen recently, from every context event that has the attribute.
  const attribute = query.splitAttribute;
  const valuesKey = attribute ? `${modelKey}:${attribute}` : '';
  useEffect(() => {
    if (!valuesKey || !attribute) {
      return;
    }
    const withAttribute = events.filter((e) => e.attributes?.includes(attribute));
    let cancelled = false;
    Promise.all(withAttribute.map((e) => datasource.getEventValues(e.id, attribute).catch(() => [])))
      .then((lists) => {
        const seen: string[] = [];
        for (const v of lists.flat()) {
          if (!seen.includes(v.value)) {
            seen.push(v.value);
          }
        }
        if (!cancelled) {
          setValuesAnswer({ key: valuesKey, list: seen.sort() });
        }
      })
      .catch(() => !cancelled && setValuesAnswer({ key: valuesKey, list: [] }));
    return () => {
      cancelled = true;
    };
  }, [datasource, valuesKey, attribute, events]);
  const values = useMemo(() => (valuesAnswer?.key === valuesKey ? valuesAnswer.list : []), [valuesAnswer, valuesKey]);

  const attributeOptions = useMemo<Array<ComboboxOption<string>>>(() => {
    const opts = attributes.map((a) => ({ label: a, value: a }));
    // Keep a saved attribute (or a variable) visible.
    if (attribute && !opts.some((o) => o.value === attribute)) {
      opts.unshift({ label: attribute, value: attribute });
    }
    return opts;
  }, [attributes, attribute]);

  const valueOptions = useMemo<Array<ComboboxOption<string>>>(() => {
    const opts: Array<ComboboxOption<string>> = values.map((v) => ({ label: v, value: v }));
    for (const v of query.splitValues ?? []) {
      if (!opts.some((o) => o.value === v)) {
        opts.push({ label: v, value: v });
      }
    }
    return opts;
  }, [values, query.splitValues]);

  if (attributeOptions.length === 0) {
    return null;
  }
  return (
    <InlineField
      label="Split by"
      labelWidth={LABEL_WIDTH}
      tooltip="Give each value of an event attribute its own series, e.g. flour used per Silo. Flow stores these split values for measures that have the event, with the attribute selected, in their context. Without a split, each period's total is read. The values listed are those seen in the last 90 days; others can be typed."
    >
      <Stack gap={1} wrap="wrap" alignItems="center">
        <Combobox
          id="query-editor-split-attribute"
          width={20}
          isClearable
          createCustomValue
          placeholder="None (totals)"
          options={attributeOptions}
          value={attribute ?? null}
          onChange={(o) => update({ splitAttribute: o?.value, splitValues: undefined })}
        />
        {attribute && (
          <MultiCombobox
            id="query-editor-split-values"
            width={40}
            placeholder="All values"
            createCustomValue
            options={valueOptions}
            value={query.splitValues ?? []}
            onChange={(opts) => update({ splitValues: opts.length ? opts.map((o) => o.value) : undefined })}
          />
        )}
      </Stack>
    </InlineField>
  );
}

function DependenciesQueryEditor({ datasource, query, onChange, onRunQuery }: Props) {
  const items = useMemo(() => query.items ?? [], [query.items]);
  const summary = useSummary(datasource, items);
  const update = (patch: Partial<FlowQuery>) => {
    onChange({ ...query, ...patch });
    onRunQuery();
  };
  return (
    <>
      <ItemsPicker
        datasource={datasource}
        items={items}
        onChange={(next) => update({ items: next })}
        tooltip="Each picked measure is the root of a tree. A metric adds a tree for each of its measures."
      />
      <InlineField
        label="Direction"
        labelWidth={LABEL_WIDTH}
        tooltip="Built from: the measures each one is calculated, aggregated or set from, and theirs in turn. Used by: the measures calculated, aggregated or set from it. Used by reads how every measure is built, so it takes longer on large models."
      >
        <RadioButtonGroup<DepDirection>
          options={[
            { label: 'Built from', value: 'inputs' },
            { label: 'Used by', value: 'usedBy' },
          ]}
          value={query.depDirection ?? 'inputs'}
          onChange={(v) => update({ depDirection: v })}
        />
      </InlineField>
      <InlineField
        label="Depth"
        labelWidth={LABEL_WIDTH}
        tooltip="How many levels to follow from each measure. Default 10."
      >
        <Input
          id="query-editor-dep-depth"
          type="number"
          min={1}
          width={10}
          placeholder="10"
          defaultValue={query.depDepth ?? ''}
          onBlur={(e) => update({ depDepth: Number(e.currentTarget.value) || undefined })}
        />
      </InlineField>
      <InlineField
        label="Values"
        labelWidth={LABEL_WIDTH}
        tooltip="Show each model measure's latest value in the dashboard's time range: the latest period with a value for period measures (in the datasource's default calendar), the last value for tags. Template measures have no values."
      >
        <InlineSwitch
          id="query-editor-dep-values"
          label="Latest values"
          showLabel
          value={query.depValues !== 'none'}
          onChange={(e) => update({ depValues: e.currentTarget.checked ? undefined : 'none' })}
        />
      </InlineField>
      {query.depValues !== 'none' && (
        <CalendarField
          datasource={datasource}
          value={query.calendarId}
          context={query.measureVariable ? undefined : summary?.context}
          onChange={(calendarId) => update({ calendarId })}
          tooltip="Period measures show their latest value in this calendar. Only the calendars the picked measures have as context in Flow are listed; an input measure without it shows a dash (click it for why). Tags do not use a calendar."
        />
      )}
      <InlineField
        label="Names"
        labelWidth={LABEL_WIDTH}
        tooltip="Full name: Flow's Metric.Measure name, with any parent measures. Measure name: only the measure's own name, which keeps nested measures short. Click a node for its full path either way."
      >
        <RadioButtonGroup<'full' | 'measure'>
          options={[
            { label: 'Full name', value: 'full' },
            { label: 'Measure name', value: 'measure' },
          ]}
          value={query.depNames ?? 'full'}
          onChange={(v) => update({ depNames: v === 'measure' ? 'measure' : undefined })}
        />
      </InlineField>
    </>
  );
}

/**
 * Shows the measures' Flow limits as dashed lines. Limits belong to a
 * calendar (or event) in Flow, so only those of the query's calendar are
 * offered. A measure can have several (Site, Zone, ...), and drawing every
 * set at once is hard to read, so they are picked by name; switching on
 * picks the first.
 */
function LimitsField({
  datasource,
  query,
  items,
  update,
}: {
  datasource: DataSource;
  query: FlowQuery;
  items: QueryItem[];
  update: (patch: Partial<FlowQuery>) => void;
}) {
  const eventId = query.context === 'event' ? query.eventId : undefined;
  const key = [items.map(itemKey).join(','), query.calendarId ?? 0, eventId ?? 0].join('|');
  const [answer, setAnswer] = useState<{ key: string; names: string[] }>();
  useEffect(() => {
    if (!items.length) {
      return;
    }
    let cancelled = false;
    datasource
      .getLimitNames(items, query.calendarId, eventId)
      .then((names) => !cancelled && setAnswer({ key, names }))
      .catch(() => !cancelled && setAnswer({ key, names: [] }));
    return () => {
      cancelled = true;
    };
    // key stands for items, calendar and event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasource, key]);
  const names = useMemo(() => (answer?.key === key ? answer.names : undefined), [answer, key]);

  const on = query.limits === 'lines';
  const options = useMemo<Array<ComboboxOption<string>>>(() => {
    const opts: Array<ComboboxOption<string>> = (names ?? []).map((n) => ({ label: n, value: n }));
    for (const n of query.limitNames ?? []) {
      if (!opts.some((o) => o.value === n)) {
        opts.push({ label: n, value: n, description: 'Not set for these measures in this calendar' });
      }
    }
    return opts;
  }, [names, query.limitNames]);

  return (
    <InlineField
      label="Limits"
      labelWidth={LABEL_WIDTH}
      tooltip="Show limit values: draws the limits' values as dashed lines beside each series (e.g. Site high, Site target), bounds red and targets green. A limit changed over time steps where its new setting starts, as Flow applies it to each period. Only the limits of the query's calendar (or event) are offered; pick which to draw, or none for all. A value taken from another measure is drawn from that measure's value for the same period."
    >
      <Stack gap={1} wrap="wrap" alignItems="center">
        <InlineSwitch
          id="query-editor-limits"
          label="Show limit values"
          showLabel
          value={on}
          onChange={(e) =>
            update(
              e.currentTarget.checked
                ? { limits: 'lines', limitNames: names?.length ? [names[0]] : undefined }
                : { limits: undefined, limitNames: undefined }
            )
          }
        />
        {on && (
          <MultiCombobox
            width={40}
            placeholder={names !== undefined && names.length === 0 ? 'No limits in this calendar' : 'All limits'}
            options={options}
            value={query.limitNames ?? []}
            onChange={(opts) => update({ limitNames: opts.length ? opts.map((o) => o.value) : undefined })}
          />
        )}
      </Stack>
    </InlineField>
  );
}

/**
 * Reads the measures over one batch and, optionally, a golden batch, both
 * on time since their start, with a band around the golden values.
 */
function BatchFields({ query, update }: { query: FlowQuery; update: (patch: Partial<FlowQuery>) => void }) {
  const styles = useStyles2(getStyles);
  const on = !!query.batch;
  return (
    <>
      <GroupHeading title="Batch" />
      <InlineField
        label="Batch"
        labelWidth={LABEL_WIDTH}
        tooltip="A Periods (batches) variable of this data source, such as $batch. The measures are read over that batch instead of the dashboard's time range, with time as seconds since the batch's start: use the Trend panel. Empty: the dashboard's time range, as usual."
      >
        <VariablePicker
          id="query-editor-batch"
          kind="eventPeriods"
          placeholder="$batch"
          value={query.batch}
          onChange={(batch) => update({ batch })}
        />
      </InlineField>
      {on && (
        <InlineField
          label="Time axis"
          labelWidth={LABEL_WIDTH}
          tooltip="Since batch start: every run from 0 s, to compare batches from different days side by side; use the Trend panel. % of batch: every run from 0 to 100 % of its own length, so batches of different lengths line up by phase (halfway is 50 % in both); a running batch's 100 % is the golden batch's length; use the Trend panel. Clock time: the batch at its real times, with the golden run laid from the batch's start (and past now while the batch runs, to show where it should be heading); use the Time series panel. Its series offer a Zoom to this batch link that sets the time range to the batch."
        >
          <RadioButtonGroup<'elapsed' | 'percent' | 'clock'>
            options={[
              { label: 'Since batch start', value: 'elapsed' },
              { label: '% of batch', value: 'percent' },
              { label: 'Clock time', value: 'clock' },
            ]}
            value={query.batchAxis ?? 'elapsed'}
            onChange={(v) => update({ batchAxis: v === 'elapsed' ? undefined : v })}
          />
        </InlineField>
      )}
      {on && (
        <InlineField
          label="Values"
          labelWidth={LABEL_WIDTH}
          tooltip="As measured: the values as they are, for temperatures, pressures, levels. Change since start: each run's first value is subtracted, so every run starts at 0 and shows what it added. Use it for counters (energy, flow or production totals), whose raw reading only shows where the counter happened to be, so a batch can be compared with the golden one: lower at the end used less."
        >
          <RadioButtonGroup<'measured' | 'change'>
            options={[
              { label: 'As measured', value: 'measured' },
              { label: 'Change since start', value: 'change' },
            ]}
            value={query.batchValues === 'change' ? 'change' : 'measured'}
            onChange={(v) => update({ batchValues: v === 'change' ? 'change' : undefined })}
          />
        </InlineField>
      )}
      {on && (
        <InlineField
          label="Compare with"
          labelWidth={LABEL_WIDTH}
          tooltip="A reference (golden) batch, such as $golden: the same measures over that batch, aligned on its start, drawn dashed beside the batch's. With several golden batches (a multi-value variable), the dashed line is their mean and the band spans their lowest to highest values, widened by Band if set."
        >
          <VariablePicker
            id="query-editor-golden"
            kind="eventPeriods"
            placeholder="$golden"
            value={query.golden}
            onChange={(golden) => update({ golden })}
          />
        </InlineField>
      )}
      {on && query.golden && (
        <InlineField
          label="Band"
          labelWidth={LABEL_WIDTH}
          tooltip="A shaded band around the golden batch's values, to see where the batch strays from it. ± amount: a fixed amount in the measure's own unit (kg, °C, ...), e.g. 20 for ± 20 kg. ± %: a percentage of the golden value at each point, e.g. 5 for ± 5 %."
        >
          <Stack gap={1} alignItems="center">
            <RadioButtonGroup<'none' | 'absolute' | 'percent'>
              options={[
                { label: 'None', value: 'none' },
                { label: '± amount', value: 'absolute' },
                { label: '± %', value: 'percent' },
              ]}
              value={query.bandMode ?? (query.band ? 'absolute' : 'none')}
              onChange={(v) =>
                update(
                  v === 'none'
                    ? { band: undefined, bandMode: undefined }
                    : // Each mode starts afresh: the other mode's number means something else.
                      { bandMode: v, band: v === 'percent' ? 5 : undefined }
                )
              }
            />
            {(query.bandMode ?? (query.band ? 'absolute' : undefined)) && (
              <Input
                key={query.bandMode ?? 'absolute'}
                id="query-editor-band"
                type="number"
                width={12}
                min={0}
                placeholder={query.bandMode === 'percent' ? '5' : 'e.g. 20'}
                suffix={query.bandMode === 'percent' ? '%' : undefined}
                defaultValue={query.band ?? ''}
                onBlur={(e) => {
                  const v = Number(e.currentTarget.value);
                  update({ band: v > 0 ? v : undefined });
                }}
              />
            )}
            {query.bandMode === 'absolute' && <span className={styles.hint}>in the measure&apos;s unit</span>}
          </Stack>
        </InlineField>
      )}
    </>
  );
}

/** Picks the Flow calendar period measures are read in; unset is the datasource default. */
function CalendarField({
  datasource,
  value,
  context,
  onChange,
  tooltip,
}: {
  datasource: DataSource;
  value?: number;
  /** The measures' context: only its calendars are listed. Undefined lists all. */
  context?: SelectionContext;
  onChange: (calendarId: number | undefined) => void;
  tooltip: string;
}) {
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    datasource
      .getCalendars()
      .then((list) => !cancelled && setCalendars(list))
      .catch((err) => !cancelled && setError(err?.data?.message ?? err?.message ?? 'Could not load calendars'));
    return () => {
      cancelled = true;
    };
  }, [datasource]);

  const options = useMemo<Array<ComboboxOption<number>>>(() => {
    // With no calendar context to go by (none recorded), list them all.
    const inContext = context?.calendars.length ? new Map(context.calendars.map((c) => [c.id, c.measures])) : undefined;
    const listed = calendars
      .filter((c) => !inContext || inContext.has(c.id) || c.id === value)
      .map((c) => {
        const n = inContext?.get(c.id);
        let description = c.description;
        if (inContext && n === undefined) {
          description = 'Not in the context of the selected measures';
        } else if (context && n !== undefined && n < context.measures) {
          description = `In the context of ${n} of ${context.measures} measures`;
        }
        return { label: c.name, value: c.id, description };
      });
    return [{ label: 'Datasource default', value: 0 }, ...listed];
  }, [calendars, context, value]);

  return (
    <InlineField label="Calendar" labelWidth={LABEL_WIDTH} invalid={!!error} error={error} tooltip={tooltip}>
      <Combobox
        id="query-editor-calendar"
        width={30}
        options={options}
        value={value ?? 0}
        onChange={(o) => onChange(o?.value || undefined)}
      />
    </InlineField>
  );
}

function GroupHeading({ title, count }: { title: string; count?: number }) {
  const styles = useStyles2(getStyles);
  return (
    <div className={styles.group}>
      {title}
      {count !== undefined && <span className={styles.groupCount}>{count}</span>}
    </div>
  );
}

/** What an item is, for its chip: tag, a period such as hourly, or metric. */
function itemKind(item: QueryItem): string {
  if (item.type === 'folder' || item.type === 'metric' || item.type === 'event') {
    return item.type;
  }
  if (item.interval === 'timestamp') {
    return 'tag';
  }
  return item.interval || 'measure';
}

function ItemChip({ item, onRemove }: { item: QueryItem; onRemove: () => void }) {
  const styles = useStyles2(getStyles);
  const kind = itemKind(item);
  return (
    <span
      className={styles.chip}
      title={`${item.tree === 'template' ? 'Template ' : ''}${item.type} ${item.id}: ${item.label}`}
    >
      {item.type === 'measure' ? (
        <MeasureIcon interval={item.interval} retrieval={item.retrieval} size={14} />
      ) : (
        <Icon
          name={
            item.type === 'folder'
              ? 'folder'
              : item.type === 'metric'
                ? 'cube'
                : item.type === 'event'
                  ? 'bolt'
                  : kind === 'tag'
                    ? 'chart-line'
                    : 'clock-nine'
          }
          size="sm"
        />
      )}
      {item.tree === 'template' && <span className={styles.chipTag}>template</span>}
      <span className={styles.chipLabel}>{item.label}</span>
      <span className={styles.chipKind}>{kind}</span>
      <IconButton name="times" size="sm" aria-label={`Remove ${item.label}`} onClick={onRemove} />
    </span>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  itemsRow: css({
    display: 'flex',
    alignItems: 'flex-start',
    gap: theme.spacing(1),
    width: '100%',
  }),
  browseButton: css({ flexShrink: 0, height: theme.spacing(4) }),
  chips: css({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing(0.5),
    minHeight: theme.spacing(4),
    flex: 1,
    minWidth: 0,
  }),
  placeholder: css({ color: theme.colors.text.secondary }),
  hint: css({ color: theme.colors.text.secondary, alignSelf: 'center', padding: theme.spacing(0, 1) }),
  chip: css({
    display: 'inline-flex',
    alignItems: 'center',
    gap: theme.spacing(0.5),
    maxWidth: '100%',
    padding: theme.spacing(0.25, 0.5, 0.25, 1),
    borderRadius: theme.shape.radius.default,
    background: theme.colors.background.secondary,
    border: `1px solid ${theme.colors.border.weak}`,
  }),
  chipTag: css({ fontSize: theme.typography.bodySmall.fontSize, color: theme.colors.primary.text }),
  chipKind: css({
    fontSize: theme.typography.bodySmall.fontSize,
    color: theme.colors.text.secondary,
    padding: theme.spacing(0, 0.5),
    borderRadius: theme.shape.radius.pill,
    border: `1px solid ${theme.colors.border.weak}`,
  }),
  chipLabel: css({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }),
  sectionToggle: css({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(0.5),
    marginTop: theme.spacing(1),
    padding: 0,
    background: 'none',
    border: 'none',
    color: theme.colors.text.secondary,
    fontSize: theme.typography.bodySmall.fontSize,
    fontWeight: theme.typography.fontWeightMedium,
    textTransform: 'uppercase',
    cursor: 'pointer',
    '&:hover': { color: theme.colors.text.primary },
  }),
  group: css({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(1),
    marginTop: theme.spacing(1),
    fontSize: theme.typography.bodySmall.fontSize,
    fontWeight: theme.typography.fontWeightMedium,
    color: theme.colors.text.secondary,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  }),
  groupCount: css({
    padding: theme.spacing(0, 0.75),
    borderRadius: theme.shape.radius.pill,
    background: theme.colors.background.secondary,
    textTransform: 'none',
  }),
});
