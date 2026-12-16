namespace school.fees;

using { cuid, managed } from '@sap/cds/common';

entity Classes : cuid, managed {
  name        : String(50) @mandatory;        // e.g. "Class 10 - A"
  annualFee   : Decimal(10,2) @mandatory;     // total fee for one academic year
  students    : Association to many Students on students.class = $self;
}

entity Students : cuid, managed {
  rollNo      : String(20) @mandatory;
  name        : String(100) @mandatory;
  parentPhone : String(15);
  class       : Association to Classes @mandatory;
  payments    : Composition of many FeePayments on payments.student = $self;
  // calculated by the service (srv/fee-service.js), not stored
  virtual paidAmount    : Decimal(10,2);
  virtual pendingAmount : Decimal(10,2);
  virtual feeStatus     : String(10);         // PAID | PARTIAL | DUE
}

@assert.unique: { receiptNo: [ receiptNo ] }
entity FeePayments : cuid, managed {
  student     : Association to Students @mandatory @assert.target;
  amount      : Decimal(10,2) @mandatory;
  paidOn      : Date @mandatory;
  @assert.range
  mode        : String(10) enum { CASH; UPI; CARD; BANK } default 'UPI';
  receiptNo   : String(30);
}

// last receipt number issued per year; internal, not exposed by the service
entity ReceiptCounters {
  key year   : Integer;
      lastNo : Integer default 0;
}
