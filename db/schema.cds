namespace school.fees;

using { cuid, managed } from '@sap/cds/common';

/** A school year, e.g. 2026-27 running from 2026-04-01 to 2027-03-31. Years must not overlap. */
@assert.unique: { code: [ code ] }
entity AcademicYears : cuid, managed {
  code        : String(9) @mandatory;         // e.g. "2026-27"
  startDate   : Date @mandatory;
  endDate     : Date @mandatory;
}

/** A class section that exists every year, e.g. "Class 10 - A". */
entity Classes : cuid, managed {
  name        : String(50) @mandatory;
  fees        : Composition of many ClassFees on fees.class = $self;
}

/** Annual fee of a class in one academic year. */
@assert.unique: { classInYear: [ class, academicYear ] }
entity ClassFees : cuid, managed {
  class        : Association to Classes @mandatory @assert.target;
  academicYear : Association to AcademicYears @mandatory @assert.target;
  annualFee    : Decimal(10,2) @mandatory;
}

entity Students : cuid, managed {
  rollNo      : String(20) @mandatory;
  name        : String(100) @mandatory;
  parentPhone : String(15);
  enrollments : Composition of many Enrollments on enrollments.student = $self;
  payments    : Composition of many FeePayments on payments.student = $self;
  // current academic year, calculated by the service (srv/fee-service.js), not stored
  virtual className     : String(50);
  virtual paidAmount    : Decimal(10,2);
  virtual pendingAmount : Decimal(10,2);
  virtual feeStatus     : String(10);         // PAID | PARTIAL | DUE | NO_FEE
  // dues of all years together, including earlier years
  virtual totalPending  : Decimal(10,2);
}

/** Which class a student is in for one academic year: one row per student per year. */
@assert.unique: { studentInYear: [ student, academicYear ] }
entity Enrollments : cuid, managed {
  student      : Association to Students @mandatory @assert.target;
  academicYear : Association to AcademicYears @mandatory @assert.target;
  class        : Association to Classes @mandatory @assert.target;
  fee          : Association to ClassFees on fee.class = class and fee.academicYear = academicYear;
  // running total of this year's payments; only the service changes it, inside the
  // payment's transaction, with a check-and-add UPDATE so it can never pass the fee
  @readonly
  paidAmount   : Decimal(10,2) default 0;
  annualFee    : Decimal(10,2) = fee.annualFee;
  pendingAmount: Decimal(10,2) = case when coalesce(fee.annualFee, 0) > paidAmount
                                      then coalesce(fee.annualFee, 0) - paidAmount else 0 end;
  feeStatus    : String(10)    = case when fee.annualFee is null    then 'NO_FEE'
                                      when paidAmount >= fee.annualFee then 'PAID'
                                      when paidAmount > 0           then 'PARTIAL'
                                      else 'DUE' end;
}

@assert.unique: { receiptNo: [ receiptNo ] }
entity FeePayments : cuid, managed {
  student      : Association to Students @mandatory @assert.target;
  // the year this payment is for; defaults to the year that contains paidOn
  academicYear : Association to AcademicYears @assert.target;
  amount       : Decimal(10,2) @mandatory;
  paidOn       : Date @mandatory;
  @assert.range
  mode         : String(10) enum { CASH; UPI; CARD; BANK } default 'UPI';
  receiptNo    : String(30);
}

// last receipt number issued per year; internal, not exposed by the service
entity ReceiptCounters {
  key year   : Integer;
      lastNo : Integer default 0;
}
