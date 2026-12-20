// Writes <out>/result.json in the shape of contract C2: every selected test as
// not_run first, rewritten as each one finishes, so a run that stops part-way
// names what it never reached.

import type { FullConfig, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { execFileSync } from 'node:child_process';
import { renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readStack } from './stack';

interface Row {
  name: string;
  areas: string[];
  status: 'pass' | 'fail' | 'not_run';
  detail: string;
  duration_ms: number | null;
  evidence: string | null;
}

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

export default class ResultReporter implements Reporter {
  private out = process.env.HARKLIGHT_E2E_OUT!;
  private rows = new Map<string, Row>();
  private started = new Date().toISOString();
  private finished: string | null = null;
  private broken = false;
  private omitted: string[] = [];

  onBegin(_config: FullConfig, suite: Suite) {
    for (const test of suite.allTests()) {
      this.rows.set(test.id, {
        name: test.titlePath().slice(2).join(' › '),
        areas: test.tags.map((tag) => tag.slice(1)),
        status: 'not_run',
        detail: 'not reached',
        duration_ms: null,
        evidence: null,
      });
    }
    this.write();
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const row = this.rows.get(test.id)!;
    if (result.status === 'skipped') {
      const inapplicable = test.annotations.find((annotation) => annotation.type === 'inapplicable');
      if (inapplicable?.description) {
        this.rows.delete(test.id);
        this.omitted.push(`${row.name} left out: ${inapplicable.description}`);
      } else {
        row.detail = 'skipped';
      }
    } else {
      row.status = result.status === 'passed' ? 'pass' : 'fail';
      row.detail = result.status === 'passed' ? '' : (result.error?.message ?? result.status).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 2000);
      row.duration_ms = Math.round(result.duration);
      const file = result.attachments.find((a) => a.path)?.path;
      row.evidence = file ? relative(this.out, join(file, '..')) : null;
    }
    this.write();
  }

  onError() {
    this.broken = true;
  }

  onEnd() {
    this.finished = new Date().toISOString();
    this.write();
  }

  private write() {
    const servers = Object.fromEntries(
      Object.entries(readStack().servers).map(([name, s]: [string, any]) => [
        name,
        { version: s.version, package_sha256: s.package_sha256 ?? null, source_commit: s.source_commit ?? null },
      ]),
    );
    const commit = git('rev-parse', 'HEAD');
    const select = process.env.HARKLIGHT_E2E_SELECT!;
    const operations = [...this.rows.values()];
    const versions: Record<string, string> = { server: Object.values(servers)[0].version };
    // The bundle's version only the caller knows; without it, none is claimed.
    if (process.env.HARKLIGHT_E2E_WEB_VERSION) versions.web = process.env.HARKLIGHT_E2E_WEB_VERSION;
    try {
      versions.agent = execFileSync(process.env.HARKLIGHT_E2E_AGENT!, ['--version'], { encoding: 'utf8' }).trim().split(' ').at(-1)!;
    } catch {
      // An Agent without --version is left out.
    }
    const result = {
      schema: 1,
      suite: 'web',
      suite_commit: commit,
      select: select === 'all' ? 'all' : select.split(','),
      versions,
      servers,
      started_at: this.started,
      finished_at: this.finished,
      operations,
      ...(this.omitted.length ? { note: this.omitted.join('\n') } : {}),
      passed: this.finished !== null && !this.broken && operations.every((row) => row.status === 'pass'),
    };
    const path = join(this.out, 'result.json');
    writeFileSync(`${path}.tmp`, JSON.stringify(result, null, 2));
    renameSync(`${path}.tmp`, path);
  }
}
