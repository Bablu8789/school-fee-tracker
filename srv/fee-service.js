import cds from '@sap/cds'

const db = () => cds.entities('school.fees')
/** today as YYYY-MM-DD in the server's local time zone */
const today = () => new Date().toLocaleDateString('sv')
/** key of the entity a PATCH / DELETE / bound call is addressed to */
const keyOf = req => req.data?.ID ?? req.params.at(-1)?.ID ?? req.params.at(-1)

export default class FeeService extends cds.ApplicationService {
  init() {
    const { Students, FeePayments, Enrollments, ClassFees, AcademicYears } = this.entities

    // ================= fee payments =================

    this.before(['CREATE', 'UPDATE'], FeePayments, async req => {
      const d = req.data
      if (d.amount !== undefined && !(Number(d.amount) > 0))
        return req.reject(400, 'Amount must be greater than zero', 'amount')
      if (d.paidOn && d.paidOn > today())
        return req.reject(400, 'Payment date cannot be in the future', 'paidOn')

      // a manually entered receipt number must not exist yet
      if (d.receiptNo) {
        const id = keyOf(req)
        const clash = await SELECT.one.from(db().FeePayments).columns('ID')
          .where({ receiptNo: d.receiptNo, ...(id && { ID: { '!=': id } }) })
        if (clash) return req.reject(409, `Receipt number ${d.receiptNo} already exists`, 'receiptNo')
      }

      const old = req.event === 'UPDATE' ? await SELECT.one.from(db().FeePayments, keyOf(req)) : null
      if (req.event === 'UPDATE' && !old) return req.reject(404, 'Payment not found')

      // the academic year defaults to the one that contains the payment date
      if (!old && !d.academicYear_ID && d.paidOn) {
        const y = await this.#yearOn(d.paidOn)
        if (!y) return req.reject(400, `No academic year covers ${d.paidOn}`, 'paidOn')
        d.academicYear_ID = y.ID
      }

      // keep the enrollment's paid total in step; this also blocks overpayment
      const studentID = d.student_ID ?? old?.student_ID
      const yearID = d.academicYear_ID ?? old?.academicYear_ID
      const amount = Number(d.amount ?? old?.amount)
      if (!studentID || !yearID || !(amount > 0)) return // missing values: generic @mandatory checks report them
      if (old && old.student_ID === studentID && old.academicYear_ID === yearID) {
        await this.#addPaid(req, studentID, yearID, amount - Number(old.amount), Number(old.amount))
      } else {
        if (old) await this.#addPaid(req, old.student_ID, old.academicYear_ID, -Number(old.amount))
        await this.#addPaid(req, studentID, yearID, amount)
      }

      if (req.event === 'CREATE' && !d.receiptNo) d.receiptNo = await this.#nextReceiptNo()
    })

    this.before('DELETE', FeePayments, async req => {
      const old = await SELECT.one.from(db().FeePayments, keyOf(req))
      if (old) await this.#addPaid(req, old.student_ID, old.academicYear_ID, -Number(old.amount))
    })

    // ================= enrollments, class fees, academic years =================

    this.#unique(Enrollments, ['student_ID', 'academicYear_ID'], 'This student is already enrolled in that academic year')
    this.#unique(ClassFees, ['class_ID', 'academicYear_ID'], 'A fee for this class and academic year already exists')
    this.#unique(AcademicYears, ['code'], 'This academic year already exists')

    this.before('UPDATE', Enrollments, async req => {
      const e = await SELECT.one.from(db().Enrollments, keyOf(req))
      if (!e) return
      const moves = ['student_ID', 'academicYear_ID'].some(k => k in req.data && req.data[k] !== e[k])
      if (moves && Number(e.paidAmount) > 0)
        return req.reject(409, 'Payments are booked on this enrollment; the student or year cannot be changed')
    })

    this.before('DELETE', Enrollments, async req => {
      const e = await SELECT.one.from(db().Enrollments, keyOf(req))
      if (e && Number(e.paidAmount) > 0)
        return req.reject(409, 'Payments are booked on this enrollment; it cannot be deleted')
    })

    this.before(['CREATE', 'UPDATE'], AcademicYears, async req => {
      const id = keyOf(req)
      const old = req.event === 'UPDATE' ? await SELECT.one.from(db().AcademicYears, id) : {}
      const start = req.data.startDate ?? old?.startDate, end = req.data.endDate ?? old?.endDate
      if (!start || !end) return
      if (start >= end) return req.reject(400, 'Start date must be before end date', 'endDate')
      const overlap = await SELECT.one.from(db().AcademicYears).columns('code')
        .where({ startDate: { '<=': end }, endDate: { '>=': start }, ...(id && { ID: { '!=': id } }) })
      if (overlap) return req.reject(409, `Dates overlap with academic year ${overlap.code}`, 'startDate')
    })

    this.before('CREATE', ClassFees, req => {
      if (req.data.annualFee !== undefined && !(Number(req.data.annualFee) > 0))
        return req.reject(400, 'Annual fee must be greater than zero', 'annualFee')
    })

    // ================= students: current-year figures =================

    this.after('READ', Students, async rows => {
      const list = (Array.isArray(rows) ? rows : rows ? [rows] : []).filter(r => r.ID)
      if (!list.length) return
      const current = await this.#yearOn(today())
      const enrollments = await SELECT.from(db().Enrollments, e => {
        e.student_ID, e.academicYear_ID, e.paidAmount, e.pendingAmount, e.feeStatus, e.class(c => { c.name })
      }).where({ student_ID: { in: list.map(r => r.ID) } })
      for (const r of list) {
        const mine = enrollments.filter(e => e.student_ID === r.ID)
        const now = mine.find(e => e.academicYear_ID === current?.ID)
        r.className = now?.class?.name ?? null
        r.paidAmount = now ? Number(now.paidAmount) : null
        r.pendingAmount = now ? Number(now.pendingAmount) : null
        r.feeStatus = now?.feeStatus ?? null
        r.totalPending = mine.reduce((sum, e) => sum + Number(e.pendingAmount), 0)
      }
    })

    this.on('feeSummary', Students, async req => {
      const id = keyOf({ params: req.params })
      const code = req.data.year
      if (!await SELECT.one.from(db().Students, id).columns('ID')) return req.reject(404, 'Student not found')
      const y = code ? await SELECT.one.from(db().AcademicYears).where({ code }) : await this.#yearOn(today())
      if (!y) return req.reject(404, code ? `Academic year ${code} not found` : 'No academic year covers today')
      const e = await SELECT.one.from(db().Enrollments, e => {
        e.annualFee, e.paidAmount, e.pendingAmount, e.feeStatus, e.class(c => { c.name })
      }).where({ student_ID: id, academicYear_ID: y.ID })
      if (!e) return req.reject(404, `Student is not enrolled in ${y.code}`)
      return {
        academicYear: y.code, className: e.class?.name,
        fee: e.annualFee == null ? null : Number(e.annualFee),
        paid: Number(e.paidAmount), pending: Number(e.pendingAmount), status: e.feeStatus,
      }
    })

    this.on('pendingFees', async () => {
      const rows = await SELECT.from(db().Enrollments, e => {
        e.pendingAmount, e.student(s => { s.rollNo, s.name }), e.class(c => { c.name }), e.academicYear(y => { y.code })
      }).where`pendingAmount > 0`
      return rows.map(e => ({
        rollNo: e.student.rollNo, name: e.student.name, academicYear: e.academicYear.code,
        class: e.class.name, pending: Number(e.pendingAmount),
      })).sort((a, b) => b.pending - a.pending) // sorted here: orderBy on the calculated field ignored 'desc'
    })

    return super.init()
  }

  /**
   * Adds `delta` to the paid total of the student's enrollment in that year.
   * An increase is a single check-and-add UPDATE (`... where paidAmount <= fee - delta`),
   * so the database itself refuses it when parallel payments would together exceed
   * the fee: no gap between reading the pending amount and writing the new total.
   * `credit` is the old amount of a payment being edited, for the error message only.
   */
  async #addPaid(req, studentID, yearID, delta, credit = 0) {
    if (!delta) return
    const { Enrollments } = db()
    const e = await SELECT.one.from(Enrollments).columns('ID', 'annualFee')
      .where({ student_ID: studentID, academicYear_ID: yearID })
    if (!e) return req.reject(400, 'Student is not enrolled in this academic year', 'academicYear_ID')
    if (delta < 0) return UPDATE(Enrollments, e.ID).with({ paidAmount: { '+=': delta } })
    if (e.annualFee == null) return req.reject(400, 'No fee is set for this class in this academic year')
    const fee = Number(e.annualFee)
    const changed = await UPDATE(Enrollments).with({ paidAmount: { '+=': delta } })
      .where`ID = ${e.ID} and paidAmount <= ${fee - delta}`
    if (!changed) {
      const { paidAmount } = await SELECT.one.from(Enrollments, e.ID).columns('paidAmount')
      const allowed = Math.max(fee - Number(paidAmount), 0) + credit
      return req.reject(400, `Amount exceeds pending fee of ${allowed}`, 'amount')
    }
  }

  /** the academic year that contains the given date */
  #yearOn(date) {
    return SELECT.one.from(db().AcademicYears).where`startDate <= ${date} and endDate >= ${date}`
  }

  /** rejects a CREATE / UPDATE that would duplicate the given combination of fields (409) */
  #unique(entity, fields, message) {
    this.before(['CREATE', 'UPDATE'], entity, async req => {
      if (!fields.some(f => f in req.data)) return
      const id = keyOf(req)
      const old = req.event === 'UPDATE' ? await SELECT.one.from(entity, id) : {}
      const values = Object.fromEntries(fields.map(f => [f, req.data[f] ?? old?.[f]]))
      if (Object.values(values).some(v => v == null)) return
      const clash = await SELECT.one.from(entity).columns('ID').where({ ...values, ...(id && { ID: { '!=': id } }) })
      if (clash) return req.reject(409, message)
    })
  }

  /**
   * Next receipt number, e.g. RCPT-2026-00042: a running number per calendar year.
   * The counter row is incremented with a single UPDATE inside the request's
   * transaction, so the database serialises parallel payments and no two get the
   * same number. The unique constraint on receiptNo is a second safety net.
   */
  async #nextReceiptNo() {
    const { ReceiptCounters } = db()
    const year = new Date().getFullYear()
    const updated = await UPDATE(ReceiptCounters, year).with({ lastNo: { '+=': 1 } })
    if (!updated) {
      // first receipt of the year: create the counter row
      try { await INSERT.into(ReceiptCounters).entries({ year, lastNo: 1 }) }
      catch { await UPDATE(ReceiptCounters, year).with({ lastNo: { '+=': 1 } }) } // created in parallel
    }
    const { lastNo } = await SELECT.one.from(ReceiptCounters, year).columns('lastNo')
    return `RCPT-${year}-${String(lastNo).padStart(5, '0')}`
  }
}
