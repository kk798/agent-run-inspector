import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../App';
import { generateRuns } from '../data/generate';
import { REVIEWS_KEY, loadReviews } from '../hooks/useReviews';
import { VirtualList } from './VirtualList';

const runs = generateRuns();
const longest = [...runs].sort((a, b) => b.steps.length - a.steps.length)[0]!;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => window.localStorage.clear());

describe('VirtualList', () => {
  it('renders only a window of rows for very long lists', () => {
    const items = Array.from({ length: 5000 }, (_, i) => i);
    render(
      <VirtualList
        items={items}
        rowHeight={40}
        ariaLabel="numbers"
        renderRow={(n, _i, style) => (
          <div key={n} role="option" aria-selected={false} style={style}>
            row {n}
          </div>
        )}
      />,
    );
    const rendered = screen.getAllByRole('option');
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(60);
    expect(screen.queryByText('row 4999')).toBeNull();
  });

  it('scrolls a far-away row into the rendered window', () => {
    const items = Array.from({ length: 5000 }, (_, i) => i);
    render(
      <VirtualList
        items={items}
        rowHeight={40}
        ariaLabel="numbers"
        scrollToIndex={4800}
        renderRow={(n, _i, style) => (
          <div key={n} role="option" aria-selected={false} style={style}>
            row {n}
          </div>
        )}
      />,
    );
    expect(screen.getByText('row 4800')).toBeInTheDocument();
  });
});

describe('App', () => {
  it('filters the run list by status', async () => {
    const user = userEvent.setup();
    render(<App runs={runs} />);
    const list = screen.getByRole('listbox', { name: 'Runs' });
    const all = within(list).getAllByRole('option').length;
    expect(all).toBe(runs.length);

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'failed');
    const failed = within(screen.getByRole('listbox', { name: 'Runs' })).getAllByRole('option');
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.length).toBeLessThan(all);
    for (const row of failed) expect(within(row).getByText('Failed')).toBeInTheDocument();
  });

  it('opens a long run with a virtualized timeline', async () => {
    const user = userEvent.setup();
    render(<App runs={runs} />);
    await user.type(screen.getByRole('searchbox'), longest.id);
    await user.click(within(screen.getByRole('listbox', { name: 'Runs' })).getByText(longest.task));
    const timeline = screen.getByRole('listbox', { name: `Steps of ${longest.id}` });
    expect(longest.steps.length).toBeGreaterThan(2000);
    expect(within(timeline).getAllByRole('option').length).toBeLessThan(80);
  });

  it('jumps from an issue to its step', async () => {
    const user = userEvent.setup();
    const flagged = runs.find((r) => r.id === 'run-1229') ?? runs[0]!;
    window.history.replaceState(null, '', `/#/${flagged.id}/issues`);
    render(<App runs={runs} />);
    const goTo = screen.getAllByRole('button', { name: /Go to step/ })[0]!;
    const step = Number(/\d+/.exec(goTo.textContent ?? '')?.[0]);
    await user.click(goTo);
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('complementary', { name: `Step ${step} details` })).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/${flagged.id}/timeline/${step}`);
  });

  it('requires a reason before approving or rejecting, and persists the decision', async () => {
    const user = userEvent.setup();
    const run = runs[0]!;
    window.history.replaceState(null, '', `/#/${run.id}/timeline`);
    render(<App runs={runs} />);

    const submit = () => screen.getByRole('button', { name: /Reject run|Approve run/ });
    expect(submit()).toBeDisabled();
    await user.click(screen.getByLabelText('Reject'));
    expect(submit()).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason/), 'too short');
    expect(submit()).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason/), ' but now long enough');
    await act(async () => user.click(submit()));

    expect(screen.getByText('✗ Rejected')).toBeInTheDocument();
    const stored = loadReviews(window.localStorage);
    expect(stored[run.id]).toMatchObject({ decision: 'rejected', reason: 'too short but now long enough' });
    expect(window.localStorage.getItem(REVIEWS_KEY)).toContain(run.id);
    const row = within(screen.getByRole('listbox', { name: 'Runs' })).getByText(run.id).closest('li')!;
    expect(within(row).getByText('Rejected')).toBeInTheDocument();
  });

  it('keeps working when storage is unavailable', () => {
    const broken = { getItem: () => { throw new Error('blocked'); } };
    expect(loadReviews(broken)).toEqual({});
    expect(loadReviews({ getItem: () => '{not json' })).toEqual({});
  });
});

describe('Claude Code session import', () => {
  const session = readFileSync(resolve(process.cwd(), 'src/import/__fixtures__/sample-session.jsonl'), 'utf8');

  it('imports a session file, opens it and flags the retried failure', async () => {
    const user = userEvent.setup();
    render(<App runs={runs} />);
    await user.upload(screen.getByTestId('import-input'), new File([session], 'sample-session.jsonl', { type: 'application/json' }));

    expect(await screen.findByText(/Imported sample-session\.jsonl \(12 steps\)/)).toBeInTheDocument();
    expect(within(screen.getByRole('listbox', { name: 'Runs' })).getAllByRole('option')).toHaveLength(runs.length + 1);
    expect(screen.getByRole('heading', { name: 'Fix zero-padding in date formatter' })).toBeInTheDocument();
    expect(screen.getByText('Imported session')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Issues/ }));
    expect(screen.getByText(/Bash failed 2× with the same arguments/)).toBeInTheDocument();
  });

  it('explains when a file is not a session', async () => {
    const user = userEvent.setup();
    render(<App runs={runs} />);
    await user.upload(screen.getByTestId('import-input'), new File(['hello'], 'notes.jsonl'));
    expect(await screen.findByText(/notes\.jsonl has no Claude Code messages/)).toBeInTheDocument();
    expect(within(screen.getByRole('listbox', { name: 'Runs' })).getAllByRole('option')).toHaveLength(runs.length);
  });
});
