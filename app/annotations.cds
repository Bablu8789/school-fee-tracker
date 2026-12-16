using FeeService from '../srv/fee-service';

annotate FeeService.Students with @(
  UI.HeaderInfo: { TypeName: 'Student', TypeNamePlural: 'Students', Title: { Value: name }, Description: { Value: rollNo } },
  UI.SelectionFields: [ rollNo, name, class_ID ],
  UI.LineItem: [
    { Value: rollNo,        Label: 'Roll No' },
    { Value: name,          Label: 'Name' },
    { Value: class.name,    Label: 'Class' },
    { Value: paidAmount,    Label: 'Paid' },
    { Value: pendingAmount, Label: 'Pending' },
    { Value: feeStatus,     Label: 'Status' }
  ],
  UI.FieldGroup #Main: { Data: [
    { Value: rollNo, Label: 'Roll No' }, { Value: name, Label: 'Name' },
    { Value: class_ID, Label: 'Class' }, { Value: parentPhone, Label: 'Parent Phone' },
    { Value: paidAmount, Label: 'Paid' }, { Value: pendingAmount, Label: 'Pending' }, { Value: feeStatus, Label: 'Status' }
  ]},
  UI.Facets: [
    { $Type: 'UI.ReferenceFacet', Label: 'Details',  Target: '@UI.FieldGroup#Main' },
    { $Type: 'UI.ReferenceFacet', Label: 'Payments', Target: 'payments/@UI.LineItem' }
  ]
);
annotate FeeService.Students with {
  class @Common: { Text: class.name, TextArrangement: #TextOnly,
    ValueList: { CollectionPath: 'Classes', Parameters: [
      { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: class_ID, ValueListProperty: 'ID' },
      { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'name' } ] } };
};
annotate FeeService.FeePayments with @(
  UI.LineItem: [
    { Value: receiptNo, Label: 'Receipt' }, { Value: paidOn, Label: 'Paid On' },
    { Value: amount, Label: 'Amount' },     { Value: mode, Label: 'Mode' }
  ]
);
annotate FeeService.Classes with @(
  UI.LineItem: [ { Value: name, Label: 'Class' }, { Value: annualFee, Label: 'Annual Fee' } ]
);
