// The Findings side panel: severity → finding → the places in code it points at.

import * as vscode from 'vscode';
import type { FindingsStore } from './store.ts';
import { SEVERITIES, SEVERITY_LABEL, findingLabel, locationLabel } from './types.ts';
import type { Finding, Severity } from './types.ts';

export type Node =
  | { kind: 'severity'; severity: Severity; findings: Finding[] }
  | { kind: 'finding'; finding: Finding }
  | { kind: 'location'; finding: Finding; index: number };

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

  private groups: Array<Extract<Node, { kind: 'severity' }>> = [];
  private findingNodes = new Map<string, Extract<Node, { kind: 'finding' }>>();

  /** Set by the extension when it knows how to link a finding to the Cantina web app. */
  hasWebLinks = false;
  private readonly store: FindingsStore;

  constructor(store: FindingsStore) {
    this.store = store;
    this.rebuild();
    store.onChange(() => {
      this.rebuild();
      this.changed.fire();
    });
  }

  refresh(): void {
    this.changed.fire();
  }

  nodeFor(findingId: string): Node | undefined {
    return this.findingNodes.get(findingId);
  }

  private rebuild(): void {
    this.groups = SEVERITIES.map((severity) => ({
      kind: 'severity' as const,
      severity,
      findings: this.store.findings
        .filter((finding) => finding.severity === severity)
        .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity)),
    })).filter((group) => group.findings.length > 0);
    this.findingNodes = new Map(
      this.store.findings.map((finding) => [finding.id, { kind: 'finding' as const, finding }]),
    );
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.groups;
    if (node.kind === 'severity') {
      return node.findings.flatMap((finding) => this.findingNodes.get(finding.id) ?? []);
    }
    if (node.kind === 'finding') {
      return node.finding.relatedFiles.map((_, index) => ({
        kind: 'location' as const,
        finding: node.finding,
        index,
      }));
    }
    return [];
  }

  getParent(node: Node): Node | undefined {
    if (node.kind === 'severity') return undefined;
    if (node.kind === 'finding') {
      return this.groups.find((group) => group.severity === node.finding.severity);
    }
    return this.findingNodes.get(node.finding.id);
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

    if (node.kind === 'finding') {
      const { finding } = node;
      const files = finding.relatedFiles;
      const item = new vscode.TreeItem(
        findingLabel(finding),
        files.length > 1
          ? vscode.TreeItemCollapsibleState.Collapsed
          : vscode.TreeItemCollapsibleState.None,
      );
      item.id = `finding:${finding.id}`;
      item.description = finding.status.replace(/_/g, ' ');
      item.contextValue = this.hasWebLinks && finding.number !== null ? 'finding.linked' : 'finding';
      // The title and description were written by someone else: plain text only.
      const tooltip = new vscode.MarkdownString();
      tooltip.appendText(
        `${findingLabel(finding)}\n${SEVERITY_LABEL[finding.severity]} · ${finding.status}` +
          (finding.createdBy ? ` · ${finding.createdBy}` : '') +
          (files.length ? `\n${files.map(locationLabel).join('\n')}` : '\nNo code location'),
      );
      item.tooltip = tooltip;
      if (files.length > 0) {
        item.command = {
          command: 'cantinaLens.openLocation',
          title: 'Open Finding Location',
          arguments: [finding.id, 0],
        };
      }
      return item;
    }

    const file = node.finding.relatedFiles[node.index];
    const item = new vscode.TreeItem(
      file ? locationLabel(file) : '(missing)',
      vscode.TreeItemCollapsibleState.None,
    );
    item.id = `location:${node.finding.id}:${node.index}`;
    item.iconPath = new vscode.ThemeIcon('go-to-file');
    item.command = {
      command: 'cantinaLens.openLocation',
      title: 'Open Finding Location',
      arguments: [node.finding.id, node.index],
    };
    return item;
  }
}
