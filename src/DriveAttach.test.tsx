// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  requestGoogleTokenWithConsent: vi.fn(async () => 'ya29.test-token'),
  ensureDriveFolderForUser: vi.fn(async () => ({ id: 'folder_1', name: 'Change makers' })),
  uploadFileToDriveFolder: vi.fn(async () => 'drive_file_1'),
  listDriveFiles: vi.fn(async () => [
    { id: 'img_1', name: 'รูปกิจกรรม.jpg', mimeType: 'image/jpeg', size: '204800', webViewLink: 'https://drive.google.com/file/d/img_1/view' },
    { id: 'doc_1', name: 'กำหนดการ.pdf', mimeType: 'application/pdf', size: '102400', webViewLink: 'https://drive.google.com/file/d/doc_1/view' },
  ]),
  downloadDriveFile: vi.fn(async () => new Blob(['fake-jpeg'], { type: 'image/jpeg' })),
  driveViewUrl: (id: string) => `https://drive.google.com/file/d/${id}/view`,
  friendlyGoogleError: (err: unknown) => (err instanceof Error ? err.message : 'เชื่อมต่อ Google ไม่สำเร็จ'),
  DRIVE_SCOPES: ['drive.file'],
  DRIVE_READ_SCOPES: ['drive.readonly', 'drive.file'],
}));

vi.mock('./lib/googleClient', () => mocks);
vi.mock('./lib/mediaClient', () => ({
  uploadMediaImage: vi.fn(async () => 'https://storage.example/drive-copy.jpg'),
}));

import { DriveAttachButton } from './components/DriveAttachButton';

const UID = 'uid_org1';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requestGoogleTokenWithConsent.mockResolvedValue('ya29.test-token');
  mocks.ensureDriveFolderForUser.mockResolvedValue({ id: 'folder_1', name: 'Change makers' });
  mocks.uploadFileToDriveFolder.mockResolvedValue('drive_file_1');
  mocks.downloadDriveFile.mockResolvedValue(new Blob(['fake-jpeg'], { type: 'image/jpeg' }));
});

afterEach(() => {
  cleanup();
});

describe('DriveAttachButton (Org Members)', () => {
  it('DA-01: hidden for web members and signed-out users', () => {
    const { container } = render(<DriveAttachButton uid={UID} isOrgMember={false} />);
    expect(container.textContent).toBe('');
    cleanup();
    const second = render(<DriveAttachButton uid={null} isOrgMember />);
    expect(second.container.textContent).toBe('');
  });

  it('DA-02: picking an existing Drive image copies it into system media for the caller', async () => {
    const onSelectImage = vi.fn();
    render(
      <DriveAttachButton
        uid={UID}
        isOrgMember
        orgId="org_alpha"
        kind="any"
        onSelectImage={onSelectImage}
        onSelectAttachment={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'แนบไฟล์จาก Google Drive' }));
    fireEvent.click(await screen.findByRole('button', { name: /โหลดรายการไฟล์จาก Drive ของฉัน/ }));

    expect(await screen.findByText('รูปกิจกรรม.jpg')).toBeTruthy();
    const pickButtons = await screen.findAllByRole('button', { name: /ใช้ไฟล์นี้/ });
    fireEvent.click(pickButtons[0]);

    await waitFor(() => expect(onSelectImage).toHaveBeenCalled());
    expect(onSelectImage.mock.calls[0][0]).toBe('https://storage.example/drive-copy.jpg');
    expect(mocks.downloadDriveFile).toHaveBeenCalledWith('ya29.test-token', 'img_1');
    expect(await screen.findByText(/แนบไฟล์ “รูปกิจกรรม\.jpg” จาก Google Drive เรียบร้อยแล้ว/)).toBeTruthy();
  });

  it('DA-03: picking an existing Drive document attaches its Drive link (no media copy)', async () => {
    const onSelectAttachment = vi.fn();
    render(
      <DriveAttachButton
        uid={UID}
        isOrgMember
        orgId="org_alpha"
        kind="any"
        onSelectImage={vi.fn()}
        onSelectAttachment={onSelectAttachment}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'แนบไฟล์จาก Google Drive' }));
    fireEvent.click(await screen.findByRole('button', { name: /โหลดรายการไฟล์จาก Drive ของฉัน/ }));

    expect(await screen.findByText('กำหนดการ.pdf')).toBeTruthy();
    const pickButtons = await screen.findAllByRole('button', { name: /ใช้ไฟล์นี้/ });
    fireEvent.click(pickButtons[1]);

    await waitFor(() => expect(onSelectAttachment).toHaveBeenCalled());
    expect(onSelectAttachment.mock.calls[0][0]).toEqual(
      expect.objectContaining({ fileId: 'doc_1', url: 'https://drive.google.com/file/d/doc_1/view' })
    );
  });

  it('DA-04: local upload goes to the user Drive folder first, then attaches', async () => {
    const onSelectAttachment = vi.fn();
    const { container } = render(
      <DriveAttachButton uid={UID} isOrgMember orgId="org_alpha" onSelectAttachment={onSelectAttachment} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'แนบไฟล์จาก Google Drive' }));
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['%PDF-fake'], 'เอกสารงาน.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(onSelectAttachment).toHaveBeenCalled());
    expect(mocks.uploadFileToDriveFolder).toHaveBeenCalledWith(
      'ya29.test-token',
      'folder_1',
      'เอกสารงาน.pdf',
      file,
      'application/pdf'
    );
    expect(await screen.findByText(/แนบไฟล์ “เอกสารงาน\.pdf” จาก Google Drive เรียบร้อยแล้ว/)).toBeTruthy();
  });
});
