// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Rule } from '@altum/core';
import { mkMap } from '../../core/test/helpers';
import { RulesEditor } from '../src/screens/architecture/RulesEditor';
import { PathsEditor } from '../src/screens/architecture/PathsEditor';

afterEach(cleanup);
const nodes = () => mkMap([
  { id: 'domain', kind: 'layer', name: 'Domain' },
  { id: 'infra', kind: 'layer', name: 'Infrastructure' },
]).nodes;

describe('RulesEditor', () => {
  it('adds a may-not-depend-on rule with a bare map id target', async () => {
    const onChange = vi.fn();
    render(<RulesEditor rules={[]} mapNodes={nodes()} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'may-not-depend-on');
    await userEvent.selectOptions(screen.getByLabelText('Target'), 'infra');
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([{ type: 'may-not-depend-on', target: 'infra' }]);
  });

  it('adds may-depend-only-on (multi), placement and note rules after the existing ones', async () => {
    const onChange = vi.fn();
    const existing: Rule[] = [{ type: 'note', text: 'keep it pure' }];
    render(<RulesEditor rules={existing} mapNodes={nodes()} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'may-depend-only-on');
    await userEvent.selectOptions(screen.getByLabelText('Targets'), ['domain', 'infra']);
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onChange).toHaveBeenLastCalledWith([...existing, { type: 'may-depend-only-on', targets: ['domain', 'infra'] }]);

    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'placement');
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'module');
    await userEvent.type(screen.getByLabelText('Pattern'), 'src/**/*.ts');
    await userEvent.type(screen.getByLabelText('Note'), 'all code');
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onChange).toHaveBeenLastCalledWith([...existing, { type: 'placement', kind: 'module', pattern: 'src/**/*.ts', note: 'all code' }]);

    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'note');
    await userEvent.type(screen.getByLabelText('Text'), 'be nice');
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onChange).toHaveBeenLastCalledWith([...existing, { type: 'note', text: 'be nice' }]);
  });

  it('shows rules with ruleText, removes and edits them', async () => {
    const onChange = vi.fn();
    const rules: Rule[] = [{ type: 'may-not-depend-on', target: 'infra' }, { type: 'note', text: 'hello' }];
    render(<RulesEditor rules={rules} mapNodes={nodes()} onChange={onChange} />);
    expect(screen.getByText('may not depend on infra')).toBeTruthy();
    expect(screen.getByText('note: hello')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Remove rule 1' }));
    expect(onChange).toHaveBeenLastCalledWith([rules[1]]);

    await userEvent.click(screen.getByRole('button', { name: 'Edit rule 2' }));
    const text = screen.getByLabelText('Text');
    await userEvent.clear(text);
    await userEvent.type(text, 'bye');
    await userEvent.click(screen.getByRole('button', { name: 'Save rule' }));
    expect(onChange).toHaveBeenLastCalledWith([rules[0], { type: 'note', text: 'bye' }]);
  });

  it('does not add an incomplete rule', async () => {
    const onChange = vi.fn();
    render(<RulesEditor rules={[]} mapNodes={nodes()} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'note');
    expect((screen.getByRole('button', { name: 'Add rule' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(document.body).queryByText(/note:/)).toBeNull();
  });
});

describe('PathsEditor', () => {
  it('commits an edited glob on blur as one onChange with the whole list', async () => {
    const onChange = vi.fn();
    render(<PathsEditor paths={['src/a/**', 'src/b/**']} onChange={onChange} />);
    const first = screen.getByLabelText('Path 1');
    await userEvent.clear(first);
    await userEvent.type(first, 'src/core/**');
    await userEvent.tab();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(['src/core/**', 'src/b/**']);
  });

  it('adds and removes globs; blank rows are dropped', async () => {
    const onChange = vi.fn();
    render(<PathsEditor paths={['src/a/**']} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add path' }));
    await userEvent.type(screen.getByLabelText('Path 2'), 'lib/**');
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(['src/a/**', 'lib/**']);
    await userEvent.click(screen.getByRole('button', { name: 'Remove path 1' }));
    expect(onChange).toHaveBeenLastCalledWith(['lib/**']);
  });

  it('keeps the draft and says not saved when the write fails', async () => {
    const onChange = vi.fn().mockResolvedValue(false);
    render(<PathsEditor paths={['a']} onChange={onChange} />);
    const p = screen.getByLabelText('Path 1');
    await userEvent.type(p, 'b');
    await userEvent.tab();
    expect(await screen.findByText('not saved')).toBeTruthy();
    expect((screen.getByLabelText('Path 1') as HTMLInputElement).value).toBe('ab');
  });
});
