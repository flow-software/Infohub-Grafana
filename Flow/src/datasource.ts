import {
  CoreApp,
  CustomVariableSupport,
  DataQueryRequest,
  DataQueryResponse,
  DataSourceInstanceSettings,
  dateTimeFormat,
  FieldType,
  ScopedVars,
} from '@grafana/data';
import { DataSourceWithBackend, getTemplateSrv } from '@grafana/runtime';
import { map, Observable } from 'rxjs';

import { VariableQueryEditor } from './components/VariableQueryEditor';

import {
  AttributeValueOption,
  BrowseNode,
  Calendar,
  ChartNode,
  ContextEvent,
  DEFAULT_QUERY,
  FlowOptions,
  FlowQuery,
  itemKey,
  QueryItem,
  SelectionSummary,
  Tree,
} from './types';

/** The backend's mark for an instant in text, e.g. {{time:1760869560000}}. */
const TIME_MARK = /\{\{time:(-?\d+)\}\}/g;

/**
 * Shows the times the backend marks in text (node menus, annotation and
 * comment tooltips) in the dashboard's time zone, as panels show their time
 * axes: the backend is not told that zone.
 */
/**
 * Marks golden runs moved onto a batch's clock time (the backend sets
 * meta.custom.goldenOffsetMs) the way Grafana marks a panel's time
 * comparison, so the Time series tooltip shows the golden value and its
 * difference next to the batch's. Grafana's marks are internal; if a
 * version stops recognising them, the golden line is simply drawn as is.
 */
export function markGoldenComparison(response: DataQueryResponse): DataQueryResponse {
  for (const frame of response.data ?? []) {
    const diffMs = frame.meta?.custom?.goldenOffsetMs;
    if (typeof diffMs !== 'number') {
      continue;
    }
    frame.meta = { ...frame.meta, timeCompare: { diffMs, isTimeShiftQuery: true } } as typeof frame.meta;
    // Only the golden value: the band's edges are not comparisons of their own.
    for (const field of (frame.fields ?? []).slice(0, 2)) {
      if (field.type === FieldType.number) {
        field.config = {
          ...field.config,
          custom: { ...field.config?.custom, timeCompare: { diffMs, isTimeShiftQuery: true } },
        };
      }
    }
  }
  return response;
}

export function localizeTimes(response: DataQueryResponse, timeZone?: string): DataQueryResponse {
  const show = (_: string, ms: string) => dateTimeFormat(Number(ms), { timeZone, format: 'YYYY-MM-DD HH:mm' });
  for (const frame of response.data ?? []) {
    for (const field of frame.fields ?? []) {
      if (field.type !== FieldType.string) {
        continue;
      }
      const values = field.values as Array<string | null | undefined>;
      if (!values.some((v) => typeof v === 'string' && v.includes('{{time:'))) {
        continue;
      }
      field.values = values.map((v) => (typeof v === 'string' ? v.replace(TIME_MARK, show) : v));
    }
  }
  return response;
}

/** What the model browser lists: metrics and measures, or events. */
export type BrowseKind = 'measures' | 'events';

export class DataSource extends DataSourceWithBackend<FlowQuery, FlowOptions> {
  constructor(instanceSettings: DataSourceInstanceSettings<FlowOptions>) {
    super(instanceSettings);
    // Annotations on any panel: the annotation editor is the query editor,
    // started on an events query. Events become regions; on the Measures tab
    // the measures' value comments become markers.
    this.annotations = {
      getDefaultQuery: () => ({ queryType: 'events', eventFormat: 'annotations', items: [] }),
      prepareQuery: (anno) => {
        const target = anno.target;
        if (!target) {
          return undefined;
        }
        if (target.queryType === 'events') {
          return target.items?.length || target.eventVariable ? { ...target, eventFormat: 'annotations' } : undefined;
        }
        if ((target.queryType ?? 'measures') === 'measures') {
          return target.items?.length || target.measureVariable ? { ...target, annotate: 'comments' } : undefined;
        }
        return undefined;
      },
    };
    this.variables = new FlowVariableSupport(this);
  }

  getDefaultQuery(_: CoreApp): Partial<FlowQuery> {
    return DEFAULT_QUERY;
  }

  query(request: DataQueryRequest<FlowQuery>): Observable<DataQueryResponse> {
    return super
      .query(request)
      .pipe(map((response) => markGoldenComparison(localizeTimes(response, request.timezone))));
  }

  /**
   * Dashboard variables may be used in the legend, attribute names and values, event attribute names and values, and
   * as lists of measure, event or chart ids. Multi-value and All variables expand to every value.
   */
  applyTemplateVariables(query: FlowQuery, scopedVars: ScopedVars): FlowQuery {
    const srv = getTemplateSrv();
    const out: FlowQuery = {
      ...query,
      legend: query.legend ? srv.replace(query.legend, scopedVars) : query.legend,
      attributeValues: expandValues(query.attributeValues, scopedVars),
      eventValues: expandValues(query.eventValues, scopedVars),
      eventNumbers: expandValues(query.eventNumbers, scopedVars),
      batch: query.batch ? srv.replace(query.batch, scopedVars) : query.batch,
      // Several golden batches (a multi-value variable) come through as a,b,...
      golden: query.golden ? srv.replace(query.golden, scopedVars, 'csv') : query.golden,
      // An empty variable (a measure without limits) leaves no names: all are drawn.
      limitNames: expandValues(query.limitNames, scopedVars)?.filter((n) => n !== ''),
      // Attribute names may be variables too, so one dashboard serves Line, Site, ...
      attributeFilter: query.attributeFilter ? srv.replace(query.attributeFilter, scopedVars) : query.attributeFilter,
      variableAttribute: query.variableAttribute
        ? srv.replace(query.variableAttribute, scopedVars)
        : query.variableAttribute,
      eventAttribute: query.eventAttribute ? srv.replace(query.eventAttribute, scopedVars) : query.eventAttribute,
      eventAttributes: query.eventAttributes?.map((r) => ({
        ...r,
        attribute: srv.replace(r.attribute, scopedVars),
        values: expandValues(r.values, scopedVars),
      })),
      splitAttribute: query.splitAttribute ? srv.replace(query.splitAttribute, scopedVars) : query.splitAttribute,
      splitValues: expandValues(query.splitValues, scopedVars),
    };
    if (query.measureVariable) {
      const ids = expandValues([query.measureVariable], scopedVars) ?? [];
      const added: QueryItem[] = ids
        .map((v) => Number(v))
        .filter((id) => Number.isInteger(id) && id > 0)
        .map((id) => ({ tree: 'model', type: 'measure', id, label: 'measure ' + id }));
      const seen = new Set((query.items ?? []).map(itemKey));
      out.items = [...(query.items ?? []), ...added.filter((it) => !seen.has(itemKey(it)))];
    }
    if (query.eventVariable) {
      const ids = idsOf(expandValues([query.eventVariable], scopedVars));
      if (query.queryType === 'events') {
        const seen = new Set((out.items ?? []).map(itemKey));
        const added: QueryItem[] = ids.map((id) => ({ tree: 'model', type: 'event', id, label: 'event ' + id }));
        out.items = [...(out.items ?? []), ...added.filter((it) => !seen.has(itemKey(it)))];
      } else if (query.queryType === 'variable' && ids.length > 0) {
        // An event variable's values: the variable's event replaces the picked one.
        out.eventId = ids[0];
        out.items = (out.items ?? []).filter((it) => it.type !== 'event');
      } else if (query.context === 'event' && ids.length > 0) {
        out.eventId = ids[0];
      }
    }
    if (query.chartVariable) {
      const ids = idsOf(expandValues([query.chartVariable], scopedVars));
      if (ids.length > 0) {
        out.chartId = ids[0];
      }
    }
    return out;
  }

  filterQuery(query: FlowQuery): boolean {
    if (query.hide) {
      return false;
    }
    switch (query.queryType) {
      case 'chart':
        return !!query.chartId || !!query.chartVariable;
      case 'events':
        // A table of picked batches names its event through the batches.
        return (query.items?.length ?? 0) > 0 || !!query.eventVariable || !!query.batch || !!query.golden;
      case 'variable':
        return true;
      default:
        return (query.items?.length ?? 0) > 0 || !!query.measureVariable;
    }
  }

  /** Limit names the items have in a calendar, or in an event (context "event"). */
  getLimitNames(items: QueryItem[], calendarId?: number, eventId?: number): Promise<string[]> {
    const params: Record<string, string | number | string[]> = { item: items.map(itemKey) };
    if (eventId) {
      params.context = 'event';
      params.eventId = eventId;
    } else if (calendarId) {
      params.calendarId = calendarId;
    }
    return this.getResource<string[]>('limits', params);
  }

  /** Model attribute names the model's measures carry. */
  /** Model attribute names; with items, only those the items' measures carry. */
  getAttributes(items: QueryItem[] = []): Promise<string[]> {
    return this.getResource<string[]>('attributes', { item: items.map(itemKey) });
  }

  /** Values of a model attribute on the model's measures. */
  /** An attribute's values; with items, only those among the items' measures. */
  getAttributeValues(attribute: string, items: QueryItem[] = []): Promise<string[]> {
    return this.getResource<string[]>('attributeValues', { attribute, item: items.map(itemKey) });
  }

  getCalendars(): Promise<Calendar[]> {
    return this.getResource<Calendar[]>('calendars');
  }

  /**
   * Children of a folder or metric; no parent lists the root folders. With
   * kind "events", folders hold events instead of metrics.
   */
  /** The folders and metrics that hold measures of these intervals and retrieval types, at any depth. */
  browseMatches(
    tree: Tree,
    intervals: string[],
    retrievals: string[]
  ): Promise<{ folders: number[]; metrics: number[] }> {
    return this.getResource('browseMatches', { tree, interval: intervals, retrieval: retrievals });
  }

  browse(tree: Tree, parent?: Pick<BrowseNode, 'type' | 'id'>, kind?: BrowseKind): Promise<BrowseNode[]> {
    const params: Record<string, string | number> = { tree };
    if (parent) {
      params.type = parent.type;
      params.id = parent.id;
    }
    if (kind === 'events') {
      params.kind = kind;
    }
    return this.getResource<BrowseNode[]>('browse', params);
  }

  search(tree: Tree, q: string, kind?: BrowseKind): Promise<BrowseNode[]> {
    return this.getResource<BrowseNode[]>('search', kind === 'events' ? { tree, q, kind } : { tree, q });
  }

  /** Events the selected model measures have as context. */
  /** The events a chart uses, so an event-based chart's measures can be read in its event. */
  getChartEvents(chartId: number): Promise<ContextEvent[]> {
    return this.getResource<ContextEvent[]>('chartEvents', { id: chartId });
  }

  getContextEvents(items: QueryItem[]): Promise<ContextEvent[]> {
    return this.getResource<ContextEvent[]>('contextEvents', { item: items.map(itemKey) });
  }

  /** Values of an event attribute seen recently, with their colours. */
  getEventValues(
    eventId: number,
    attribute: string,
    tree: QueryItem['tree'] = 'model'
  ): Promise<AttributeValueOption[]> {
    return this.getResource<AttributeValueOption[]>('eventValues', { event: eventId, attribute, tree });
  }

  /** An event's attribute names, in Flow's order. */
  getEventAttributes(item: QueryItem): Promise<string[]> {
    return this.getResource<string[]>('eventAttributes', { tree: item.tree, event: item.id });
  }

  /** Root chart folders, or a folder's folders and charts. */
  browseCharts(folderId?: number): Promise<ChartNode[]> {
    return this.getResource<ChartNode[]>('charts', folderId ? { id: folderId } : {});
  }

  /** How many period measures and tags the items hold. */
  getSummary(items: QueryItem[]): Promise<SelectionSummary> {
    return this.getResource<SelectionSummary>('summary', { item: items.map(itemKey) });
  }
}

/**
 * Replaces dashboard variables in a list of values. A value that is a
 * multi-value variable becomes all its values, so "$line" with Line 1 and
 * Line 2 selected filters on both.
 */
/** The positive integer ids among a variable's values. */
function idsOf(values: string[] | undefined): number[] {
  return (values ?? []).map((v) => Number(v)).filter((id) => Number.isInteger(id) && id > 0);
}

/** The first model event id a variable such as $event holds now, if any. */
export function eventOfVariable(variable: string | undefined): number | undefined {
  return variable ? idsOf(expandValues([variable], {}))[0] : undefined;
}

export function expandValues(values: string[] | undefined, scopedVars: ScopedVars): string[] | undefined {
  if (!values) {
    return values;
  }
  const srv = getTemplateSrv();
  return values.flatMap((v) => {
    if (!v.includes('$')) {
      return [v];
    }
    const json = srv.replace(v, scopedVars, (value: string | string[]) =>
      JSON.stringify(Array.isArray(value) ? value : [value])
    );
    try {
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed)) {
        return parsed.map(String);
      }
    } catch {
      // Text around the variable: replace it as plain text.
    }
    return [srv.replace(v, scopedVars)];
  });
}

/** Dashboard variables: Flow model attribute values, measures and events. */
export class FlowVariableSupport extends CustomVariableSupport<DataSource, FlowQuery> {
  editor = VariableQueryEditor;

  constructor(private readonly datasource: DataSource) {
    super();
  }

  query(request: DataQueryRequest<FlowQuery>): Observable<DataQueryResponse> {
    // A new variable query has no refId, and Grafana drops results it
    // cannot match back to a query by refId: the preview showed nothing.
    const targets = request.targets.map((t) => ({
      ...t,
      refId: t.refId || 'variable',
      queryType: 'variable' as const,
    }));
    return this.datasource.query({ ...request, targets });
  }
}
