// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { OrgMember } from '../types';
import { MentionInput } from './MentionInput';

const members: OrgMember[] = [
  {
    uid: 'uid_alice',
    orgId: 'org_alpha',
    role: 'member',
    displayName: 'Alice Volunteers',
    email: 'alice@example.com',
    joinedVia: 'direct_add',
    joinedAt: '2026-12-01T00:00:00Z',
  },
  {
    uid: 'uid_bob',
    orgId: 'org_alpha',
    role: 'editor',
    displayName: 'Bob Organizer',
    email: 'bob@example.com',
    joinedVia: 'direct_add',
    joinedAt: '2026-12-01T00:00:00Z',
  },
];

afterEach(() => cleanup());

describe('MentionInput', () => {
  it('finds a member by name after @ and stores the uid as a chip', () => {
    const onChange = vi.fn();
    render(
      <MentionInput label="ผู้รับผิดชอบกิจกรรม" members={members} value={[]} onChange={onChange} />
    );

    const input = screen.getByLabelText('ผู้รับผิดชอบกิจกรรม');
    fireEvent.change(input, { target: { value: '@Ali' } });
    fireEvent.click(screen.getByRole('button', { name: /Alice Volunteers/ }));

    expect(onChange).toHaveBeenCalledWith(['uid_alice']);
  });

  it('finds a member by email and lets the user remove a chip', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <MentionInput label="ผู้รับผิดชอบกิจกรรม" members={members} value={[]} onChange={onChange} />
    );

    fireEvent.change(screen.getByLabelText('ผู้รับผิดชอบกิจกรรม'), {
      target: { value: '@bob@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Bob Organizer/ }));
    expect(onChange).toHaveBeenCalledWith(['uid_bob']);

    const onRemove = vi.fn();
    rerender(
      <MentionInput
        label="ผู้รับผิดชอบกิจกรรม"
        members={members}
        value={['uid_bob']}
        onChange={onRemove}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'เอา Bob Organizer ออก' }));
    expect(onRemove).toHaveBeenCalledWith([]);
  });
});
