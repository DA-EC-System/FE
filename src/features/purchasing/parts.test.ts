import { describe, expect, it } from 'vitest';
import { purchaseRequestMachine, supplierReturnMachine } from '@/lib/machines/purchasing';
import { blockedText, withApprovalHint } from './parts';

describe('blockedText (FE#137)', () => {
  it('nút duyệt dùng câu ngắn của Test_UI', () => {
    expect(blockedText('approve', 'second_person_required')).toBe('Người duyệt phải khác người lập phiếu.');
    expect(blockedText('approve_send', 'forbidden')).toBe('Bạn không có quyền này.');
  });

  it('nút khác giữ câu chung theo mã, không mã thì null', () => {
    expect(blockedText('record_refund', 'second_person_required')).not.toBe('Người duyệt phải khác người lập phiếu.');
    expect(blockedText('approve', null)).toBeNull();
  });
});

describe('withApprovalHint (FE#137)', () => {
  it('thêm nút duyệt mờ khi người xem thiếu quyền duyệt', () => {
    const out = withApprovalHint(purchaseRequestMachine, 'pending_approval', []);
    expect(out.map((o) => [o.transition.action, o.blocked])).toEqual([['approve', 'forbidden']]);
  });

  it('không thêm khi nút duyệt đã có, hoặc trạng thái không duyệt được', () => {
    const shown = withApprovalHint(purchaseRequestMachine, 'pending_approval', []);
    expect(withApprovalHint(purchaseRequestMachine, 'pending_approval', shown)).toHaveLength(1);
    expect(withApprovalHint(purchaseRequestMachine, 'approved', [])).toEqual([]);
  });

  it('phiếu trả chờ duyệt có nút Duyệt và gửi', () => {
    const out = withApprovalHint(supplierReturnMachine, 'pending_approval', []);
    expect(out.map((o) => o.transition.action)).toEqual(['approve_send']);
  });
});
