import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import cds from '@sap/cds'

const { GET, POST, PATCH, DELETE, data } = cds.test(import.meta.dirname + '/..')

// ---- seed data (db/data/*.csv) ----
// Class 9 - A  : annual fee 36000   Class 10 - A : annual fee 42000
const AARAV = '5a1b1c1d-0000-4000-8000-000000000001' // 9A,  paid 36000 -> PAID
const DIYA  = '5a1b1c1d-0000-4000-8000-000000000002' // 9A,  paid 12000 -> PARTIAL
const KABIR = '5a1b1c1d-0000-4000-8000-000000000003' // 10A, paid 0     -> DUE
const PAY_AARAV = 'f1b1c1d1-0000-4000-8000-000000000001' // 36000
const PAY_DIYA  = 'f1b1c1d1-0000-4000-8000-000000000002' // 12000

const admin   = { auth: { username: 'admin',   password: 'admin' } }
const teacher = { auth: { username: 'teacher', password: 'teacher' } }
const PAST = '2026-04-01'
const FUTURE = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)
const YEAR = new Date().getFullYear()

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

// every test starts from the CSV seed data
beforeEach(() => data.reset())

describe('authentication and roles', () => {
  test('anonymous request is rejected with 401', async () => {
    await fails(GET('/fees/Students'), 401)
  })

  test('teacher can read students, classes and payments', async () => {
    for (const e of ['Students', 'Classes', 'FeePayments']) {
      const { status } = await GET(`/fees/${e}`, teacher)
      assert.equal(status, 200, e)
    }
  })

  test('teacher cannot create, update or delete', async () => {
    await fails(pay({ student_ID: KABIR, amount: 100 }, teacher), 403)
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: 1 }, teacher), 403)
    await fails(DELETE(`/fees/FeePayments(${PAY_DIYA})`, teacher), 403)
    await fails(POST('/fees/Classes', { name: 'X', annualFee: 1 }, teacher), 403)
  })

  test('teacher can call feeSummary() (bug fix)', async () => {
    const { status, data } = await GET(`/fees/Students(${DIYA})/feeSummary()`, teacher)
    assert.equal(status, 200)
    assert.deepEqual({ paid: data.paid, pending: data.pending, status: data.status },
      { paid: 12000, pending: 24000, status: 'PARTIAL' })
  })
})

describe('calculated fee fields', () => {
  test('paid, pending and status for every student', async () => {
    const { data } = await GET('/fees/Students?$select=rollNo,paidAmount,pendingAmount,feeStatus&$orderby=rollNo', teacher)
    const rows = Object.fromEntries(data.value.map(s => [s.rollNo, [s.paidAmount, s.pendingAmount, s.feeStatus]]))
    assert.deepEqual(rows, {
      '9A-01':  [36000, 0,     'PAID'],
      '9A-02':  [12000, 24000, 'PARTIAL'],
      '10A-01': [0,     42000, 'DUE'],
    })
  })

  test('fields are filled when payments are expanded too', async () => {
    const { data } = await GET(`/fees/Students(${DIYA})?$expand=payments`, teacher)
    assert.equal(data.payments.length, 1)
    assert.equal(data.pendingAmount, 24000)
  })

  test('feeSummary() of an unknown student returns 404', async () => {
    await fails(GET('/fees/Students(00000000-0000-4000-8000-000000000099)/feeSummary()', teacher), 404)
  })

  test('pendingFees() lists only students with dues, highest first', async () => {
    const { data } = await GET('/fees/pendingFees()', teacher)
    assert.deepEqual(data.value.map(r => [r.rollNo, r.class, r.pending]), [
      ['10A-01', 'Class 10 - A', 42000],
      ['9A-02',  'Class 9 - A',  24000],
    ])
  })
})

describe('creating a payment', () => {
  test('valid payment is saved with a receipt number and updates the student', async () => {
    const { status, data } = await pay({ student_ID: KABIR, amount: 10000, mode: 'UPI' })
    assert.equal(status, 201)
    assert.equal(data.receiptNo, `RCPT-${YEAR}-00001`)
    const s = await student(KABIR)
    assert.deepEqual([s.paidAmount, s.pendingAmount, s.feeStatus], [10000, 32000, 'PARTIAL'])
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

  test('any payment for a fully paid student is rejected', async () => {
    await fails(pay({ student_ID: AARAV, amount: 1 }), 400)
  })

  test('overpayment through the student payments path is rejected', async () => {
    await fails(POST(`/fees/Students(${DIYA})/payments`, { amount: 99999, paidOn: PAST }, admin), 400)
  })

  test('invalid mode is rejected (bug fix)', async () => {
    const err = await fails(pay({ student_ID: KABIR, amount: 10, mode: 'CHEQUE' }), 400)
    assert.equal(err.target, 'mode')
  })

  test('payment without a student is rejected (bug fix)', async () => {
    const err = await fails(pay({ amount: 10 }), 400)
    assert.equal(err.target, 'student_ID')
  })

  test('payment for an unknown student is rejected (bug fix)', async () => {
    await fails(pay({ student_ID: '00000000-0000-4000-8000-000000000099', amount: 10 }), 400)
  })
})

describe('receipt numbers (bug fix: no clashes)', () => {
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

describe('updating a payment (bug fix: overpayment check on update)', () => {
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
  })

  test('negative amount and future date are rejected on update', async () => {
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { amount: -1 }, admin), 400)
    await fails(PATCH(`/fees/FeePayments(${PAY_DIYA})`, { paidOn: FUTURE }, admin), 400)
  })

  test('updating an unknown payment returns 404', async () => {
    await fails(PATCH('/fees/FeePayments(00000000-0000-4000-8000-000000000099)', { amount: 1 }, admin), 404)
  })
})

describe('admin maintenance', () => {
  test('admin can delete a payment and dues go back up', async () => {
    await DELETE(`/fees/FeePayments(${PAY_DIYA})`, admin)
    assert.equal((await student(DIYA)).feeStatus, 'DUE')
  })
})
