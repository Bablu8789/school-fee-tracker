import cds from '@sap/cds'

export default class FeeService extends cds.ApplicationService {
  init() {
    const { Students, FeePayments, Classes } = this.entities

    // ---- validation on fee payments ----
    this.before(['CREATE', 'UPDATE'], FeePayments, async req => {
      const { amount, paidOn, student_ID } = req.data
      if (amount !== undefined && amount <= 0)
        return req.error(400, 'Amount must be greater than zero', 'amount')
      if (paidOn && new Date(paidOn) > new Date())
        return req.error(400, 'Payment date cannot be in the future', 'paidOn')

      // do not allow paying more than the pending amount (on create and on update)
      if (amount !== undefined || student_ID !== undefined) {
        let studentID = student_ID, newAmount = amount, credit = 0
        if (req.event === 'UPDATE') {
          // on update the old amount of this payment is already counted as paid
          const old = await SELECT.one.from(FeePayments, req.data.ID ?? req.params.at(-1)?.ID ?? req.params.at(-1))
          if (!old) return req.error(404, 'Payment not found')
          studentID ??= old.student_ID
          newAmount ??= old.amount
          if (studentID === old.student_ID) credit = Number(old.amount)
        }
        if (studentID && newAmount !== undefined) {
          const s = await this.#summary(studentID)
          const allowed = s ? s.pending + credit : 0
          if (s && Number(newAmount) > allowed)
            return req.error(400, `Amount exceeds pending fee of ${allowed}`, 'amount')
        }
      }
      // a manually entered receipt number must not exist yet
      if (req.data.receiptNo) {
        const id = req.data.ID ?? req.params.at(-1)?.ID ?? req.params.at(-1)
        const clash = await SELECT.one.from(FeePayments).columns('ID')
          .where({ receiptNo: req.data.receiptNo, ...(id && { ID: { '!=': id } }) })
        if (clash) return req.error(409, `Receipt number ${req.data.receiptNo} already exists`, 'receiptNo')
      }
      if (req.event === 'CREATE' && !req.data.receiptNo)
        req.data.receiptNo = await this.#nextReceiptNo()
    })

    // ---- calculated fields on students ----
    this.after('READ', Students, async (rows, req) => {
      const list = Array.isArray(rows) ? rows : rows ? [rows] : []
      for (const r of list) {
        if (!r.ID) continue
        const s = await this.#summary(r.ID)
        if (!s) continue
        r.paidAmount = s.paid
        r.pendingAmount = s.pending
        r.feeStatus = s.status
      }
    })

    this.on('feeSummary', Students, async req => {
      const id = req.params[0]?.ID ?? req.params[0]
      const s = await this.#summary(id)
      if (!s) return req.error(404, 'Student not found')
      return s
    })

    this.on('pendingFees', async () => {
      const students = await SELECT.from(Students, s => {
        s.ID, s.rollNo, s.name, s.class(c => { c.name })
      })
      const out = []
      for (const st of students) {
        const s = await this.#summary(st.ID)
        if (s && s.pending > 0)
          out.push({ rollNo: st.rollNo, name: st.name, class: st.class?.name, pending: s.pending })
      }
      return out.sort((a, b) => b.pending - a.pending)
    })

    this.#entities = { Students, FeePayments, Classes }
    return super.init()
  }

  #entities

  /**
   * Next receipt number, e.g. RCPT-2026-00042: a running number per calendar year.
   * The counter row is incremented with a single UPDATE inside the request's
   * transaction, so the database serialises parallel payments and no two get the
   * same number. The unique constraint on receiptNo is a second safety net.
   */
  async #nextReceiptNo() {
    const { ReceiptCounters } = cds.entities('school.fees')
    const year = new Date().getFullYear()
    let updated = await UPDATE(ReceiptCounters, year).with({ lastNo: { '+=': 1 } })
    if (!updated) {
      // first receipt of the year: create the counter row
      try { await INSERT.into(ReceiptCounters).entries({ year, lastNo: 1 }) }
      catch { updated = await UPDATE(ReceiptCounters, year).with({ lastNo: { '+=': 1 } }) } // created in parallel
    }
    const { lastNo } = await SELECT.one.from(ReceiptCounters, year).columns('lastNo')
    return `RCPT-${year}-${String(lastNo).padStart(5, '0')}`
  }

  async #summary(studentID) {
    const { Students, FeePayments } = cds.entities('school.fees')
    const st = await SELECT.one.from(Students, studentID, s => { s.ID, s.class(c => { c.annualFee }) })
    if (!st) return null
    const { total } = await SELECT.one`coalesce(sum(amount),0) as total`.from(FeePayments).where({ student_ID: studentID })
    const annual = Number(st.class?.annualFee ?? 0)
    const paid = Number(total)
    const pending = Math.max(annual - paid, 0)
    const status = pending === 0 ? 'PAID' : paid > 0 ? 'PARTIAL' : 'DUE'
    return { paid, pending, status }
  }
}
