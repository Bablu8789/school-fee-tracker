using school.fees as db from '../db/schema';

@path: '/fees'
@requires: 'authenticated-user'
service FeeService {

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity Classes as projection on db.Classes;

  @restrict: [
    { grant: ['READ', 'feeSummary'], to: 'Teacher' },
    { grant: '*',                    to: 'Admin' }
  ]
  entity Students as projection on db.Students actions {
    // quick summary for one student, used by fee reminders
    function feeSummary() returns {
      paid    : Decimal(10,2);
      pending : Decimal(10,2);
      status  : String;
    };
  };

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity FeePayments as projection on db.FeePayments;

  // list of students with pending fees, for the reminder screen
  @restrict: [{ grant: 'READ', to: ['Teacher','Admin'] }]
  function pendingFees() returns array of {
    rollNo  : String;
    name    : String;
    class   : String;
    pending : Decimal(10,2);
  };
}
