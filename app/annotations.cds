using FeeService from '../srv/fee-service';

// ---------- students ----------
annotate FeeService.Students with @(
  UI.HeaderInfo: { TypeName: 'Student', TypeNamePlural: 'Students', Title: { Value: name }, Description: { Value: rollNo } },
  UI.SelectionFields: [ rollNo, name ],
  UI.LineItem: [
    { Value: rollNo,        Label: 'Roll No' },
    { Value: name,          Label: 'Name' },
    { Value: className,     Label: 'Class (this year)' },
    { Value: paidAmount,    Label: 'Paid' },
    { Value: pendingAmount, Label: 'Pending' },
    { Value: feeStatus,     Label: 'Status' },
    { Value: totalPending,  Label: 'Total Pending (all years)' }
  ],
  UI.FieldGroup #Main: { Data: [
    { Value: rollNo, Label: 'Roll No' }, { Value: name, Label: 'Name' }, { Value: parentPhone, Label: 'Parent Phone' },
    { Value: className, Label: 'Class (this year)' }, { Value: paidAmount, Label: 'Paid' },
    { Value: pendingAmount, Label: 'Pending' }, { Value: feeStatus, Label: 'Status' },
    { Value: totalPending, Label: 'Total Pending (all years)' }
  ]},
  UI.Facets: [
    { $Type: 'UI.ReferenceFacet', Label: 'Details',         Target: '@UI.FieldGroup#Main' },
    { $Type: 'UI.ReferenceFacet', Label: 'Fees by Year',    Target: 'enrollments/@UI.LineItem' },
    { $Type: 'UI.ReferenceFacet', Label: 'Payments',        Target: 'payments/@UI.LineItem' }
  ]
);

// ---------- enrollments (one row per student per year) ----------
annotate FeeService.Enrollments with @(
  UI.LineItem: [
    { Value: academicYear.code, Label: 'Year' },
    { Value: class.name,        Label: 'Class' },
    { Value: annualFee,         Label: 'Annual Fee' },
    { Value: paidAmount,        Label: 'Paid' },
    { Value: pendingAmount,     Label: 'Pending' },
    { Value: feeStatus,         Label: 'Status' }
  ]
);
annotate FeeService.Enrollments with {
  class @Common: { Text: class.name, TextArrangement: #TextOnly,
    ValueList: { CollectionPath: 'Classes', Parameters: [
      { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: class_ID, ValueListProperty: 'ID' },
      { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'name' } ] } };
  academicYear @Common: { Text: academicYear.code, TextArrangement: #TextOnly,
    ValueList: { CollectionPath: 'AcademicYears', Parameters: [
      { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: academicYear_ID, ValueListProperty: 'ID' },
      { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'code' } ] } };
};

// ---------- payments ----------
annotate FeeService.FeePayments with @(
  UI.LineItem: [
    { Value: receiptNo, Label: 'Receipt' }, { Value: academicYear.code, Label: 'For Year' },
    { Value: paidOn, Label: 'Paid On' },    { Value: amount, Label: 'Amount' }, { Value: mode, Label: 'Mode' }
  ]
);
annotate FeeService.FeePayments with {
  academicYear @Common: { Text: academicYear.code, TextArrangement: #TextOnly,
    ValueList: { CollectionPath: 'AcademicYears', Parameters: [
      { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: academicYear_ID, ValueListProperty: 'ID' },
      { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'code' } ] } };
};

// ---------- master data ----------
annotate FeeService.AcademicYears with @(
  UI.LineItem: [ { Value: code, Label: 'Year' }, { Value: startDate, Label: 'Starts' }, { Value: endDate, Label: 'Ends' } ]
);
annotate FeeService.Classes with @(
  UI.LineItem: [ { Value: name, Label: 'Class' } ],
  UI.Facets: [ { $Type: 'UI.ReferenceFacet', Label: 'Fees by Year', Target: 'fees/@UI.LineItem' } ]
);
annotate FeeService.ClassFees with @(
  UI.LineItem: [ { Value: academicYear.code, Label: 'Year' }, { Value: annualFee, Label: 'Annual Fee' } ]
);
