// The Findings side panel: severity → finding → the places in code it points at, or, when
// grouped by file, file → the findings in it → their places, or, when grouped by status,
// status → the findings that have it → their places.

import * as vscode from 'vscode';
import { filterFindings, normalizeFilter } from './filter.ts';
import { groupByFile, groupByStatus, statusLabel } from './group.ts';
import type { GroupBy } from './group.ts';
import type { FindingsStore } from './store.ts';
import { findingTooltip } from './summary.ts';
import { SEVERITIES, SEVERITY_LABEL, findingLabel, locationLabel } from './types.ts';
import type { Finding, Severity } from './types.ts';

export type { GroupBy };

type SeverityNode = { kind: 'severity'; severity: Severity; findings: Finding[] };
/** `path` is "" for the group of findings that name no file. */
type FileNode = { kind: 'file'; path: string; findings: Finding[] };
/** `status` is in one spelling (see statusKey), "" for the group of findings that have none. */
type StatusNode = { kind: 'status'; status: string; findings: Finding[] };
type GroupNode = SeverityNode | FileNode | StatusNode;
/**
 * `file` is set when the panel is grouped by file: the path of the group the node is listed
 * under. A finding in two files is then two nodes, so the path is part of what tells them apart.
 * `status` is set when the panel is grouped by status: the status of the group the node is under.
 */
type FindingNode = { kind: 'finding'; finding: Finding; file?: string; status?: string };
type LocationNode = { kind: 'location'; finding: Finding; index: number; file?: string; status?: string };

export type Node = GroupNode | FindingNode | LocationNode;

export const SEVERITY_THEME_COLOR: Record<Severity, string> = {
  critical: 'errorForeground',
  high: 'charts.red',
  medium: 'charts.orange',
  low: 'charts.yellow',
  informational: 'charts.blue',
  gas_optimization: 'charts.purple',
  unknown: 'descriptionForeground',
};

export class FindingsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private groups: GroupNode[] = [];
  private children = new Map<GroupNode, FindingNode[]>();
  /** The node to reveal for a finding: its only one, or the one under its first file. */
  private findingNodes = new Map<string, FindingNode>();
  private mode: GroupBy;
  /** The text the list is narrowed to, or "" for everything. Not kept across a reload. */
  private text = '';
  private shown = 0;

  /** Set by the extension when it knows how to link a finding to the Cantina web app. */
  hasWebLinks = false;
  private readonly store: FindingsStore;

  constructor(store: FindingsStore, groupBy: GroupBy = 'severity') {
    this.store = store;
    this.mode = groupBy;
    this.rebuild();
    store.onChange(() => {
      this.rebuild();
      this.changed.fire();
    });
  }

  refresh(): void {
    this.changed.fire();
  }

  get groupBy(): GroupBy {
    return this.mode;
  }

  setGroupBy(groupBy: GroupBy): void {
    if (this.mode === groupBy) return;
    this.mode = groupBy;
    this.rebuild();
    this.changed.fire();
  }

  get filter(): string {
    return this.text;
  }

  /** How many of the store's findings the list shows: all of them unless a filter is set. */
  get shownCount(): number {
    return this.shown;
  }

  /** Narrows the list to the findings that match `text`; "" shows them all again. */
  setFilter(text: string): void {
    const next = normalizeFilter(text);
    if (this.text === next) return;
    this.text = next;
    this.rebuild();
    this.changed.fire();
  }

  nodeFor(findingId: string): Node | undefined {
    return this.findingNodes.get(findingId);
  }

  private rebuild(): void {
    const findings = filterFindings(this.store.findings, this.text);
    this.shown = findings.length;
    if (this.mode === 'file') {
      this.groups = groupByFile(findings).map((group) => ({ kind: 'file' as const, ...group }));
    } else if (this.mode === 'status') {
      this.groups = groupByStatus(findings).map((group) => ({ kind: 'status' as const, ...group }));
    } else {
      this.groups = SEVERITIES.map((severity) => ({
        kind: 'severity' as const,
        severity,
        findings: findings
          .filter((finding) => finding.severity === severity)
          .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity)),
      })).filter((group) => group.findings.length > 0);
    }
    this.children = new Map();
    this.findingNodes = new Map();
    for (const group of this.groups) {
      const nodes = group.findings.map((finding): FindingNode =>
        group.kind === 'file'
          ? { kind: 'finding', finding, file: group.path }
          : group.kind === 'status'
            ? { kind: 'finding', finding, status: group.status }
            : { kind: 'finding', finding },
      );
      this.children.set(group, nodes);
      for (const node of nodes) {
        if (!this.findingNodes.has(node.finding.id)) this.findingNodes.set(node.finding.id, node);
      }
    }
  }

  /** The group a finding or location node is listed under. */
  private groupOf(node: FindingNode | LocationNode): GroupNode | undefined {
    return this.groups.find((group) => {
      if (group.kind === 'file') return group.path === node.file;
      if (group.kind === 'status') return group.status === node.status;
      return node.file === undefined && node.status === undefined && group.severity === node.finding.severity;
    });
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.groups;
    if (node.kind === 'severity' || node.kind === 'file' || node.kind === 'status') return this.children.get(node) ?? [];
    if (node.kind === 'finding') {
      return node.finding.relatedFiles.map((_, index) => ({
        kind: 'location' as const,
        finding: node.finding,
        index,
        ...(node.file === undefined ? {} : { file: node.file }),
        ...(node.status === undefined ? {} : { status: node.status }),
      }));
    }
    return [];
  }

  getParent(node: Node): Node | undefined {
    if (node.kind === 'severity' || node.kind === 'file' || node.kind === 'status') return undefined;
    const group = this.groupOf(node);
    if (node.kind === 'finding') return group;
    return group && this.children.get(group)?.find((child) => child.finding.id === node.finding.id);
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'severity') {
      const item = new vscode.TreeItem(
        SEVERITY_LABEL[node.severity],
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.id = `severity:${node.severity}`;
      item.description = String(node.findings.length);
      item.iconPath = new vscode.ThemeIcon(
        'circle-filled',
        new vscode.ThemeColor(SEVERITY_THEME_COLOR[node.severity]),
      );
      return item;
    }

    if (node.kind === 'file') {
      // The path comes from the findings: it is shown as a label, which VS Code keeps as text.
      const item = new vscode.TreeItem(node.path || 'No file', vscode.TreeItemCollapsibleState.Expanded);
      item.id = `file:${node.path}`;
      item.description = String(node.findings.length);
      item.iconPath = new vscode.ThemeIcon(node.path ? 'file' : 'question');
      return item;
    }

    if (node.kind === 'status') {
      // The status comes from the findings: it is shown as a label, which VS Code keeps as text.
      const item = new vscode.TreeItem(statusLabel(node.status), vscode.TreeItemCollapsibleState.Expanded);
      item.id = `status:${node.status}`;
      item.description = String(node.findings.length);
      item.iconPath = new vscode.ThemeIcon('tag');
      return item;
    }

    // Under a file the same finding can be listed more than once, so its ids carry the file.
    const suffix = node.file === undefined ? '' : `@${node.file}`;

    if (node.kind === 'finding') {
      const { finding } = node;
      const files = finding.relatedFiles;
      const item = new vscode.TreeItem(
        findingLabel(finding),
        files.length > 1
          ? vscode.TreeItemCollapsibleState.Collapsed
          : vscode.TreeItemCollapsibleState.None,
      );
      item.id = `finding:${finding.id}${suffix}`;
      // Under its status a finding has no need to repeat it; what the heading no longer says
      // is how severe it is.
      item.description =
        node.status === undefined ? finding.status.replace(/_/g, ' ') : SEVERITY_LABEL[finding.severity];
      item.contextValue = this.hasWebLinks && finding.number !== null ? 'finding.linked' : 'finding';
      // Everything in the tooltip was written by someone else, so it is a plain string: VS Code
      // shows that as text, where markdown, links and HTML in a finding stay inert. (Plain text
      // also wraps; MarkdownString.appendText would turn every space into a non-breaking one.)
      item.tooltip = findingTooltip(finding);
      if (node.file !== undefined || node.status !== undefined) {
        // The severity heading is gone in these groupings, so each finding carries its colour.
        item.iconPath = new vscode.ThemeIcon(
          'circle-filled',
          new vscode.ThemeColor(SEVERITY_THEME_COLOR[finding.severity]),
        );
      }
      if (files.length > 0) {
        // Under a file, a click goes to the finding's place in that file, not its first place anywhere.
        const index = node.file === undefined ? 0 : Math.max(0, files.findIndex((file) => file.path === node.file));
        item.command = {
          command: 'cantinaLens.openLocation',
          title: 'Open Finding Location',
          arguments: [finding.id, index],
        };
      }
      return item;
    }

    const file = node.finding.relatedFiles[node.index];
    const item = new vscode.TreeItem(
      file ? locationLabel(file) : '(missing)',
      vscode.TreeItemCollapsibleState.None,
    );
    item.id = `location:${node.finding.id}:${node.index}${suffix}`;
    item.iconPath = new vscode.ThemeIcon('go-to-file');
    item.contextValue = 'location';
    item.command = {
      command: 'cantinaLens.openLocation',
      title: 'Open Finding Location',
      arguments: [node.finding.id, node.index],
    };
    return item;
  }
}
