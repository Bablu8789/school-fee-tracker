import { describe, test, before, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import cds from '@sap/cds'

// "today" is pinned so the current academic year in the seed data (2026-27) stays current
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-16T12:00:00') })
const TODAY = '2026-12-16', FUTURE = '2026-12-17', YEAR = 2026

const { GET, POST, PATCH, DELETE, data } = cds.test(import.meta.dirname + '/..')

// ---- seed data (db/data/*.csv) ----
// years: 2025-26 (Y1), 2026-27 (Y2, current)
// fees : Class 9 - A 34000 in 2025-26, 36000 in 2026-27; Class 10 - A 42000 in 2026-27
// Aarav  9A  2026-27 paid 36000 -> PAID
// Diya   9A  2026-27 paid 12000 -> PARTIAL (24000 due)
// Kabir 10A  2026-27 paid 0     -> DUE     (42000 due)
// Kabir  9A  2025-26 paid 30000 -> PARTIAL (4000 still due from last year)
const Y1 = 'a1a1a1a1-0000-4000-8000-000000000001'
const Y2 = 'a1a1a1a1-0000-4000-8000-000000000002'
const C9 = 'c1a1b1c1-0000-4000-8000-000000000001'
const C10 = 'c1a1b1c1-0000-4000-8000-000000000002'
const AARAV = '5a1b1c1d-0000-4000-8000-000000000001'
const DIYA  = '5a1b1c1d-0000-4000-8000-000000000002'
const KABIR = '5a1b1c1d-0000-4000-8000-000000000003'
const ENR_KABIR_Y2 = 'e1000000-0000-4000-8000-000000000003'
const ENR_KABIR_Y1 = 'e1000000-0000-4000-8000-000000000004'
const PAY_AARAV = 'f1b1c1d1-0000-4000-8000-000000000001' // 36000, 2026-27
const PAY_DIYA  = 'f1b1c1d1-0000-4000-8000-000000000002' // 12000, 2026-27
const PAY_KABIR_Y1 = 'f1b1c1d1-0000-4000-8000-000000000003' // 30000, 2025-26
const NOBODY = '00000000-0000-4000-8000-000000000099'

const admin   = { auth: { username: 'admin',   password: 'admin' } }
const teacher = { auth: { username: 'teacher', password: 'teacher' } }
const PAST = '2026-06-01'

/** Asserts that a request fails with the given status; returns the OData error body. */
async function fails(request, status) {
  try { await request } catch (e) {
    const got = e.status ?? e.response?.status
    assert.equal(got, status, `expected HTTP ${status}, got ${got}: ${e.message}`)
    return e.response?.data?.error ?? {}
  }
  assert.fail(`expected HTTP ${status}, but the request succeeded`)
}

const pay = (body, user = admin) => POST('/fees/FeePayments', { paidOn: PAST, ...body }, user)
const student = async id => (await GET(`/fees/Students(${id})`, teacher)).data
const enrollment = async (studentID, yearID) => (await GET(
  `/fees/Enrollments?$filter=student_ID eq ${studentID} and academicYear_ID eq ${yearID}`, teacher)).data.value[0]

/** the stored paid total of every enrollment must equal the sum of its payments */
async function assertPaidTotalsMatchPayments() {
  const { data: { value: enrollments } } = await GET('/fees/Enrollments?$top=1000', admin)
  const { data: { value: payments } } = await GET('/fees/FeePayments?$top=1000', admin)
  for (const e of enrollments) {
    const sum = payments.filter(p => p.student_ID === e.student_ID && p.academicYear_ID === e.academicYear_ID)
      .reduce((s, p) => s + Number(p.amount), 0)
    assert.equal(Number(e.paidAmount), sum, `enrollment ${e.ID}: stored ${e.paidAmount}, payments ${sum}`)
  }
}

before(() => assert.equal(new Date().toLocaleDateString('sv'), TODAY))
// every test starts from the CSV seed data
beforeEach(() => data.reset())

describe('authentication and roles', () => {
  test('anonymous request is rejected with 401', async () => {
    await fails(GET('/fees/Students'), 401)
  })

  test('teacher can read every entity', async () => {
    for (const e of ['Students', 'Classes', 'ClassFees', 'AcademicYears', 'Enrollments', 'FeePayments']) {
      const { status } = await GET(`/fees/${e}`, teacher)
      assert.equal(status, 200, e)
    }
  })

  test('teacher cannot create, update or delete', async () => {
    await fails(pay({ student_ID: KABIR, amount: 100 }, teacher), 403)
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: 1 }, teacher), 403)
    await fails(DELETE(`/fees/FeePayments(${PAY_DIYA})`, teacher), 403)
    await fails(POST('/fees/Classes', { name: 'X' }, teacher), 403)
    await fails(POST('/fees/Enrollments', { student_ID: AARAV, academicYear_ID: Y1, class_ID: C9 }, teacher), 403)
    await fails(POST('/fees/AcademicYears', { code: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31' }, teacher), 403)
  })

  test('teacher can call feeSummary()', async () => {
    const { status, data } = await GET(`/fees/Students(${DIYA})/feeSummary(year=null)`, teacher)
    assert.equal(status, 200)
    assert.deepEqual(
      { academicYear: data.academicYear, className: data.className, fee: data.fee, paid: data.paid, pending: data.pending, status: data.status },
      { academicYear: '2026-27', className: 'Class 9 - A', fee: 36000, paid: 12000, pending: 24000, status: 'PARTIAL' })
  })
})

describe('fees per academic year', () => {
  test('students show the current year and total dues of all years', async () => {
    const { data } = await GET('/fees/Students?$orderby=rollNo', teacher)
    const rows = Object.fromEntries(data.value.map(s =>
      [s.rollNo, [s.className, s.paidAmount, s.pendingAmount, s.feeStatus, s.totalPending]]))
    assert.deepEqual(rows, {
      '9A-01':  ['Class 9 - A',  36000, 0,     'PAID',    0],
      '9A-02':  ['Class 9 - A',  12000, 24000, 'PARTIAL', 24000],
      '10A-01': ['Class 10 - A', 0,     42000, 'DUE',     46000], // + 4000 from 2025-26
    })
  })

  test('fields are filled when enrollments and payments are expanded too', async () => {
    const { data } = await GET(`/fees/Students(${KABIR})?$expand=enrollments,payments`, teacher)
    assert.equal(data.enrollments.length, 2)
    assert.equal(data.payments.length, 1)
    assert.equal(data.totalPending, 46000)
  })

  test('feeSummary() for an earlier year', async () => {
    const { data } = await GET(`/fees/Students(${KABIR})/feeSummary(year='2025-26')`, teacher)
    assert.deepEqual([data.className, data.fee, data.paid, data.pending, data.status],
      ['Class 9 - A', 34000, 30000, 4000, 'PARTIAL'])
  })

  test('feeSummary() errors: unknown student, unknown year, not enrolled', async () => {
    await fails(GET(`/fees/Students(${NOBODY})/feeSummary(year=null)`, teacher), 404)
    await fails(GET(`/fees/Students(${KABIR})/feeSummary(year='1999-00')`, teacher), 404)
    await fails(GET(`/fees/Students(${AARAV})/feeSummary(year='2025-26')`, teacher), 404)
  })

  test('pendingFees() lists every unpaid student-year, highest first', async () => {
    const { data } = await GET('/fees/pendingFees()', teacher)
    assert.deepEqual(data.value.map(r => [r.rollNo, r.academicYear, r.class, r.pending]), [
      ['10A-01', '2026-27', 'Class 10 - A', 42000],
      ['9A-02',  '2026-27', 'Class 9 - A',  24000],
      ['10A-01', '2025-26', 'Class 9 - A',  4000],
    ])
  })

  test('enrollments can be filtered and sorted by status and pending amount', async () => {
    const { data } = await GET(`/fees/Enrollments?$filter=feeStatus eq 'PARTIAL'&$orderby=pendingAmount desc&$expand=student`, teacher)
    assert.deepEqual(data.value.map(e => [e.student.rollNo, Number(e.pendingAmount)]), [['9A-02', 24000], ['10A-01', 4000]])
  })

  test('the same class can have a different fee each year', async () => {
    const { data } = await GET(`/fees/Classes(${C9})?$expand=fees($expand=academicYear)`, teacher)
    assert.deepEqual(data.fees.map(f => [f.academicYear.code, Number(f.annualFee)]).sort(),
      [['2025-26', 34000], ['2026-27', 36000]])
  })
})

describe('creating a payment', () => {
  test('valid payment gets a receipt and the current year, and updates the student', async () => {
    const { status, data } = await pay({ student_ID: KABIR, amount: 10000, mode: 'UPI' })
    assert.equal(status, 201)
    assert.equal(data.receiptNo, `RCPT-${YEAR}-00001`)
    assert.equal(data.academicYear_ID, Y2)
    const s = await student(KABIR)
    assert.deepEqual([s.paidAmount, s.pendingAmount, s.feeStatus, s.totalPending], [10000, 32000, 'PARTIAL', 36000])
  })

  test('a payment dated in an earlier year clears that year\'s dues only', async () => {
    const { data } = await pay({ student_ID: KABIR, amount: 4000, paidOn: '2026-03-15' })
    assert.equal(data.academicYear_ID, Y1)
    assert.equal((await enrollment(KABIR, Y1)).feeStatus, 'PAID')
    assert.equal((await student(KABIR)).pendingAmount, 42000)
  })

  test('the year can be given explicitly, e.g. old dues paid today', async () => {
    const { data } = await pay({ student_ID: KABIR, amount: 4000, paidOn: TODAY, academicYear_ID: Y1 })
    assert.equal(data.academicYear_ID, Y1)
    assert.equal((await student(KABIR)).totalPending, 42000)
  })

  test('payment for a year the student is not enrolled in is rejected', async () => {
    const err = await fails(pay({ student_ID: AARAV, amount: 1, academicYear_ID: Y1 }), 400)
    assert.match(err.message, /not enrolled/)
  })

  test('payment dated outside every academic year is rejected', async () => {
    const err = await fails(pay({ student_ID: KABIR, amount: 1, paidOn: '2024-01-01' }), 400)
    assert.equal(err.target, 'paidOn')
  })

  test('payment for a class without a fee for that year is rejected', async () => {
    const { data: y } = await POST('/fees/AcademicYears', { code: '2024-25', startDate: '2024-04-01', endDate: '2025-03-31' }, admin)
    await POST('/fees/Enrollments', { student_ID: KABIR, academicYear_ID: y.ID, class_ID: C9 }, admin)
    const err = await fails(pay({ student_ID: KABIR, amount: 1, academicYear_ID: y.ID }), 400)
    assert.match(err.message, /No fee/)
    assert.equal((await enrollment(KABIR, y.ID)).feeStatus, 'NO_FEE')
  })

  test('a given receipt number is kept', async () => {
    const { data } = await pay({ student_ID: KABIR, amount: 1, receiptNo: 'MANUAL-1' })
    assert.equal(data.receiptNo, 'MANUAL-1')
  })

  test('paying the exact pending amount marks the student PAID', async () => {
    await pay({ student_ID: DIYA, amount: 24000 })
    assert.equal((await student(DIYA)).feeStatus, 'PAID')
  })

  test('mode defaults to UPI', async () => {
    const { data } = await pay({ student_ID: KABIR, amount: 1 })
    assert.equal(data.mode, 'UPI')
  })

  for (const [name, amount] of [['zero', 0], ['negative', -5], ['negative string', '-5']]) {
    test(`${name} amount is rejected`, async () => {
      const err = await fails(pay({ student_ID: KABIR, amount }), 400)
      assert.equal(err.target, 'amount')
    })
  }

  test('future date is rejected', async () => {
    const err = await fails(pay({ student_ID: KABIR, amount: 100, paidOn: FUTURE }), 400)
    assert.equal(err.target, 'paidOn')
  })

  test('amount above the pending fee is rejected', async () => {
    const err = await fails(pay({ student_ID: DIYA, amount: 24001 }), 400)
    assert.match(err.message, /exceeds pending fee of 24000/)
  })

  test('old dues are checked against that year\'s fee', async () => {
    const err = await fails(pay({ student_ID: KABIR, amount: 4001, academicYear_ID: Y1 }), 400)
    assert.match(err.message, /exceeds pending fee of 4000/)
  })

  test('any payment for a fully paid student is rejected', async () => {
    await fails(pay({ student_ID: AARAV, amount: 1 }), 400)
  })

  test('overpayment through the student payments path is rejected', async () => {
    await fails(POST(`/fees/Students(${DIYA})/payments`, { amount: 99999, paidOn: PAST }, admin), 400)
  })

  test('invalid mode is rejected', async () => {
    const err = await fails(pay({ student_ID: KABIR, amount: 10, mode: 'CHEQUE' }), 400)
    assert.equal(err.target, 'mode')
  })

  test('payment without a student is rejected', async () => {
    const err = await fails(pay({ amount: 10 }), 400)
    assert.equal(err.target, 'student_ID')
  })

  test('payment for an unknown student is rejected', async () => {
    await fails(pay({ student_ID: NOBODY, amount: 10 }), 400)
  })
})

// Note: the local SQLite database runs one transaction at a time, so these tests check the
// totals under parallel requests but cannot reproduce a real race; read-then-check code
// passes them too. The race is closed by design in #addPaid (single check-and-add UPDATE),
// which holds on HANA / PostgreSQL where transactions do run in parallel.
describe('parallel payments (no overpayment)', () => {
  test('10 payments of 5000 at once against 24000 due: only 4 go through', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => pay({ student_ID: DIYA, amount: 5000 })))
    const ok = results.filter(r => r.status === 'fulfilled')
    const rejected = results.filter(r => r.status === 'rejected')
    assert.equal(ok.length, 4)
    assert.ok(rejected.every(r => (r.reason.status ?? r.reason.response?.status) === 400))
    const s = await student(DIYA)
    assert.deepEqual([s.paidAmount, s.pendingAmount], [32000, 4000])
    await assertPaidTotalsMatchPayments()
  })

  test('the paid total stays equal to the payments after creates, edits, moves and deletes', async () => {
    await pay({ student_ID: KABIR, amount: 1000 })
    await pay({ student_ID: KABIR, amount: 500, academicYear_ID: Y1 })
    await PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: 20000 }, admin)
    await PATCH(`/fees/FeePayments(${PAY_KABIR_Y1})`, { academicYear_ID: Y2 }, admin)
    await DELETE(`/fees/FeePayments(${PAY_AARAV})`, admin)
    await fails(pay({ student_ID: DIYA, amount: 999999 }), 400)
    await assertPaidTotalsMatchPayments()
  })
})

describe('receipt numbers', () => {
  test('receipts run in sequence', async () => {
    const nos = []
    for (let i = 0; i < 3; i++) nos.push((await pay({ student_ID: KABIR, amount: 1 })).data.receiptNo)
    assert.deepEqual(nos, [1, 2, 3].map(n => `RCPT-${YEAR}-0000${n}`))
  })

  test('25 payments sent at the same moment all get different receipts', async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, () => pay({ student_ID: KABIR, amount: 100 })))
    const nos = results.map(r => r.data.receiptNo)
    assert.equal(new Set(nos).size, 25, `duplicates in ${nos}`)
    assert.deepEqual(nos.toSorted(), Array.from({ length: 25 },
      (_, i) => `RCPT-${YEAR}-${String(i + 1).padStart(5, '0')}`))
  })

  test('a rejected payment does not use up a receipt number', async () => {
    await fails(pay({ student_ID: AARAV, amount: 1 }), 400)
    const { data } = await pay({ student_ID: KABIR, amount: 1 })
    assert.equal(data.receiptNo, `RCPT-${YEAR}-00001`)
  })

  test('a manual receipt number that already exists is rejected', async () => {
    await fails(pay({ student_ID: KABIR, amount: 1, receiptNo: 'RCPT-0002' }), 409)
  })

  test('saving a payment with its own receipt number is allowed', async () => {
    const { status } = await PATCH(`/fees/FeePayments(${PAY_DIYA})`, { receiptNo: 'RCPT-0002', mode: 'CASH' }, admin)
    assert.equal(status, 200)
  })

  test('changing a receipt to an existing number is rejected', async () => {
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { receiptNo: 'RCPT-0001' }, admin), 409)
  })
})

describe('updating a payment', () => {
  test('raising an amount above the annual fee is rejected', async () => {
    const err = await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: 999999 }, admin), 400)
    assert.match(err.message, /exceeds pending fee of 36000/)
    assert.equal((await student(DIYA)).paidAmount, 12000)
  })

  test('raising an amount up to the full fee is allowed', async () => {
    await PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: 36000 }, admin)
    assert.equal((await student(DIYA)).feeStatus, 'PAID')
  })

  test('changing only the mode is allowed', async () => {
    const { data } = await PATCH(`/fees/FeePayments(${PAY_AARAV})`, { mode: 'BANK' }, admin)
    assert.equal(data.mode, 'BANK')
  })

  test('moving a payment to another student checks that student\'s dues', async () => {
    // Aarav's 36000 fits Kabir's 42000 ...
    await PATCH(`/fees/FeePayments(${PAY_AARAV})`, { student_ID: KABIR }, admin)
    assert.equal((await student(KABIR)).pendingAmount, 6000)
    assert.equal((await student(AARAV)).feeStatus, 'DUE')
    // ... but Kabir now has 6000 left, so moving Diya's 12000 to him is too much
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { student_ID: KABIR }, admin), 400)
    assert.equal((await student(DIYA)).paidAmount, 12000)
  })

  test('moving a payment to another year moves the paid amount with it', async () => {
    await PATCH(`/fees/FeePayments(${PAY_KABIR_Y1})`, { academicYear_ID: Y2 }, admin)
    assert.equal(Number((await enrollment(KABIR, Y1)).paidAmount), 0)
    assert.equal((await student(KABIR)).paidAmount, 30000)
  })

  test('negative amount and future date are rejected on update', async () => {
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: -1 }, admin), 400)
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { paidOn: FUTURE }, admin), 400)
  })

  test('updating an unknown payment returns 404', async () => {
    await fails(PATCH(`/fees/FeePayments(${NOBODY})`, { amount: 1 }, admin), 404)
  })

  test('deleting a payment puts the dues back', async () => {
    await DELETE(`/fees/FeePayments(${PAY_DIYA})`, admin)
    assert.equal((await student(DIYA)).feeStatus, 'DUE')
  })
})

describe('academic years, class fees and enrollments', () => {
  test('a new year can be set up: year, class fee, enrollment, payment', async () => {
    const { data: y } = await POST('/fees/AcademicYears', { code: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31' }, admin)
    await POST('/fees/ClassFees', { class_ID: C10, academicYear_ID: y.ID, annualFee: 45000 }, admin)
    await POST('/fees/Enrollments', { student_ID: DIYA, academicYear_ID: y.ID, class_ID: C10 }, admin)
    await pay({ student_ID: DIYA, amount: 5000, academicYear_ID: y.ID })
    const e = await enrollment(DIYA, y.ID)
    assert.deepEqual([e.annualFee, e.paidAmount, e.pendingAmount].map(Number).concat(e.feeStatus), [45000, 5000, 40000, 'PARTIAL'])
  })

  test('overlapping years, reversed dates and duplicate codes are rejected', async () => {
    await fails(POST('/fees/AcademicYears', { code: 'X', startDate: '2027-01-01', endDate: '2027-12-31' }, admin), 409)
    await fails(POST('/fees/AcademicYears', { code: 'Y', startDate: '2028-04-01', endDate: '2028-03-31' }, admin), 400)
    await fails(POST('/fees/AcademicYears', { code: '2026-27', startDate: '2030-04-01', endDate: '2031-03-31' }, admin), 409)
  })

  test('a year can be edited without clashing with itself', async () => {
    const { status } = await PATCH(`/fees/AcademicYears(${Y2})`, { endDate: '2027-03-30' }, admin)
    assert.equal(status, 200)
  })

  test('a second fee for the same class and year is rejected', async () => {
    await fails(POST('/fees/ClassFees', { class_ID: C9, academicYear_ID: Y2, annualFee: 1 }, admin), 409)
  })

  test('a zero class fee is rejected', async () => {
    const { data: y } = await POST('/fees/AcademicYears', { code: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31' }, admin)
    await fails(POST('/fees/ClassFees', { class_ID: C9, academicYear_ID: y.ID, annualFee: 0 }, admin), 400)
  })

  test('a student cannot be enrolled twice in one year', async () => {
    await fails(POST('/fees/Enrollments', { student_ID: KABIR, academicYear_ID: Y2, class_ID: C9 }, admin), 409)
  })

  test('the paid total cannot be set by hand', async () => {
    await PATCH(`/fees/Enrollments(${ENR_KABIR_Y2})`, { paidAmount: 42000 }, admin)
    assert.equal(Number((await enrollment(KABIR, Y2)).paidAmount), 0)
  })

  test('changing the class changes the fee, keeping what was paid', async () => {
    await PATCH(`/fees/Enrollments(${ENR_KABIR_Y2})`, { class_ID: C9 }, admin)
    const s = await student(KABIR)
    assert.deepEqual([s.className, s.pendingAmount], ['Class 9 - A', 36000])
  })

  test('an enrollment with payments cannot be deleted or moved', async () => {
    await fails(DELETE(`/fees/Enrollments(${ENR_KABIR_Y1})`, admin), 409)
    await fails(PATCH(`/fees/Enrollments(${ENR_KABIR_Y1})`, { academicYear_ID: Y2 }, admin), 409)
  })

  test('an enrollment without payments can be deleted', async () => {
    const { status } = await DELETE(`/fees/Enrollments(${ENR_KABIR_Y2})`, admin)
    assert.equal(status, 204)
    assert.equal((await student(KABIR)).feeStatus, null)
  })
})
