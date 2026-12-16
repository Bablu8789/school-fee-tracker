using school.fees as db from '../db/schema';

@path: '/fees'
@requires: 'authenticated-user'
service FeeService {

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity AcademicYears as projection on db.AcademicYears;

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity Classes as projection on db.Classes;

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity ClassFees as projection on db.ClassFees;

  @restrict: [
    { grant: ['READ', 'feeSummary'], to: 'Teacher' },
    { grant: '*',                    to: 'Admin' }
  ]
  entity Students as projection on db.Students actions {
    // fee summary of one student for one academic year (code like '2025-26'; default: current year)
    function feeSummary(year : String) returns {
      academicYear : String;
      className    : String;
      fee          : Decimal(10,2);
      paid         : Decimal(10,2);
      pending      : Decimal(10,2);
      status       : String;
    };
  };

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity Enrollments as projection on db.Enrollments;

  @restrict: [
    { grant: 'READ', to: 'Teacher' },
    { grant: '*',    to: 'Admin' }
  ]
  entity FeePayments as projection on db.FeePayments;

  // every unpaid student-year (earlier years included), for the reminder screen
  @restrict: [{ grant: 'READ', to: ['Teacher','Admin'] }]
  function pendingFees() returns array of {
    rollNo       : String;
    name         : String;
    academicYear : String;
    class        : String;
    pending      : Decimal(10,2);
  };
}
