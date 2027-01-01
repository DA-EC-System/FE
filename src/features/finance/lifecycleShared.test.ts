import { describe, it, expect } from 'vitest';
import { validateConfig, bankRefSchema, formatPayloadValue, payloadFromText, payloadSummary, payloadToText, PAYLOAD_SCHEMAS } from './lifecycleShared';
import { feeConfigMachine } from '@/lib/machines/feeConfig';
import { resolveBlock, settlementMachine } from '@/lib/machines/settlement';
import { PERMISSIONS as P } from '@/utils/permissions';
import type { OrderPayment } from '@/types/settlement';
const admin = { accountId: 'admin', permissions: [P.financeConfigManage, P.settlementResolve] };
const ceo = { accountId: 'ceo', permissions: [P.financeConfigManage, P.financeConfigApprove, P.settlementResolve, P.settlementApprove], canSelfApprove: true };
const record = { createdBy: 'admin', effectiveFrom: '2026-11-01', today: '2026-10-30', hasDryRun: false };
describe('D4.4 cấu hình', () => {
  it('gửi duyệt cần chạy thử, chỉ duyệt được tự duyệt', () => {
    expect(feeConfigMachine.check('draft', 'submit', { actor: admin, record })).toMatchObject({ ok: false, code: 'dry_run_required' });
    expect(feeConfigMachine.check('draft', 'submit', { actor: admin, record: { ...record, hasDryRun: true } })).toMatchObject({ ok: true });
    expect(feeConfigMachine.check('pending_approval', 'approve', { actor: ceo, record: { ...record, createdBy: 'ceo' } })).toMatchObject({ ok: true, selfApproved: true });
    expect(feeConfigMachine.check('pending_approval', 'reject', { actor: ceo, record: { ...record, createdBy: 'ceo' }, reason: 'Sai phí' })).toMatchObject({ ok: false, code: 'second_person_required' });
  });
  it('không huỷ từ ngày hiệu lực, không sửa trạng thái cuối', () => {
    expect(feeConfigMachine.check('scheduled', 'cancel', { actor: admin, record: { ...record, today: '2026-11-01' } })).toMatchObject({ ok: false, code: 'config_already_effective' });
    expect(feeConfigMachine.available('superseded', ceo, record)).toHaveLength(0);
  });
  it('kiểm tiền nguyên đồng, phần trăm, ngày hồi tố và gian hàng', () => {
    expect(validateConfig({ kind: 'fee', effectiveFrom: '2026-11-01', payload: { fixedPct: 101, transactionPct: 1, servicePct: 1, optionalPct: 0, returnFee: 1.5 } })).toHaveProperty('shopId');
    expect(validateConfig({ kind: 'mismatch_threshold', effectiveFrom: 'bad', payload: { abs: -1, pct: 1, resolveLimit: 1.5 } })).toHaveProperty('payload.resolveLimit');
    expect(validateConfig({ kind: 'min_margin', effectiveFrom: '2026-11-01', payload: { pct: 10 }, isCorrection: true, supersedesId: 'x', retroactiveFrom: '2026-11-02' })).toHaveProperty('retroactiveFrom');
    expect(bankRefSchema.safeParse('   ').success).toBe(false);
    expect(validateConfig({ kind: 'min_margin', effectiveFrom: '2026-11-02', payload: { pct: 10 }, isCorrection: true, supersedesId: 'x', retroactiveFrom: '2026-11-01' }, '2026-11-01')).toHaveProperty('effectiveFrom');
  });
  it('quy tắc thuế cần outputVatPct; hiện giá trị theo đơn vị (#144)', () => {
    expect(PAYLOAD_SCHEMAS.tax_rules.safeParse({ vatPct: 1, pitPct: 0.5, milestones: [] }).success).toBe(false);
    expect(PAYLOAD_SCHEMAS.tax_rules.safeParse({ vatPct: 1, pitPct: 0.5, outputVatPct: 10, milestones: [] }).success).toBe(true);
    expect(formatPayloadValue('outputVatPct', 1.5)).toBe('1,5%');
    expect(formatPayloadValue('returnFee', 10000)).toBe('10.000 ₫');
    expect(formatPayloadValue('regime', 'household')).toBe('Hộ kinh doanh');
    expect(payloadSummary('fee', { fixedPct: 3, transactionPct: 2, servicePct: 1, optionalPct: 0, returnFee: 10000 })).toBe('Tổng phí sàn 6%, phí khi hàng hoàn 10.000 ₫/kiện');
  });
});
describe('D4.2 chốt lệch', () => {
  const payment = { status: 'mismatch', feeConfigAuthor: { id: 'other', name: 'Khác' }, needsCeoApproval: true, ceoApproval: null } as OrderPayment;
  it('Admin cần CEO duyệt khi vượt ngưỡng; CEO có thể tự chốt', () => {
    expect(resolveBlock(payment, admin)).toBe('ceo_approval_required');
    expect(resolveBlock(payment, ceo)).toBeNull();
    expect(resolveBlock({ ...payment, ceoApproval: { by: { id: 'ceo', name: 'CEO' }, at: '' } }, admin)).toBeNull();
  });
  it('người soạn phí chỉ tự chốt được theo ngoại lệ tự duyệt (CEO; BE#249)', () => {
    expect(resolveBlock({ ...payment, feeConfigAuthor: { id: 'ceo', name: 'CEO' } }, ceo)).toBeNull();
    expect(resolveBlock({ ...payment, needsCeoApproval: false, feeConfigAuthor: { id: 'admin', name: 'Admin' } }, admin)).toBe('second_person_required');
  });
  it('chốt cần lý do; điều chỉnh mới mở lại mismatch', () => {
    expect(settlementMachine.check('mismatch', 'resolve', { actor: admin })).toMatchObject({ ok: false, code: 'reason_required' });
    expect(settlementMachine.check('resolved', 'new_adjust')).toMatchObject({ ok: true, to: 'mismatch' });
  });
});

describe('đọc ô của form cấu hình', () => {
  const fee = { fixedPct: '14', transactionPct: '6', servicePct: '0', optionalPct: '0,5', perItemFee: '3.000', returnFee: '5.000' };
  it('"3.000" là 3.000 đồng, không phải 3 đồng; "0,5" là 0,5%', () => {
    const { payload, errors } = payloadFromText('fee', fee);
    expect(errors).toEqual({});
    expect(payload).toEqual({ fixedPct: 14, transactionPct: 6, servicePct: 0, optionalPct: 0.5, perItemFee: 3000, returnFee: 5000 });
  });
  it('sửa bản có phí mỗi món, làm tròn, hoa hồng theo danh mục: lưu lại không mất trường nào', () => {
    const saved = { fixedPct: 14, transactionPct: 6, servicePct: 0, optionalPct: 0, perItemFee: 3000, returnFee: 0, roundStep: 1000, roundEnding: 0, categoryRates: [{ externalCategoryId: '1', path: 'Áo', fixedPct: 10 }] };
    expect(payloadFromText('fee', payloadToText(saved), saved)).toEqual({ payload: saved, errors: {} });
  });
  it('số mơ hồ thì báo lỗi', () => {
    expect(payloadFromText('fee', { ...fee, returnFee: '150.5' }).errors).toHaveProperty(['payload.returnFee']);
  });
  it('ngưỡng doanh thu cách nhau bằng chấm phẩy; đọc lại đúng', () => {
    const saved = { vatPct: 1, pitPct: 0.5, outputVatPct: 0, milestones: [500_000_000, 3_000_000_000] };
    expect(payloadFromText('tax_rules', payloadToText(saved)).payload).toEqual(saved);
    expect(payloadFromText('tax_rules', { ...payloadToText(saved), milestones: '500,000,000' }).payload.milestones).toEqual([500_000_000]);
  });
});
