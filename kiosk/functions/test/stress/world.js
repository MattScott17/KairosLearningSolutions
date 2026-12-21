'use strict';

const { uid, randomClassValue } = require('./harness');

// A small studio: a few classes, several families with 1-3 students each in
// 1-2 classes. Everything goes through the real store API.
const buildBillingWorld = async (env, rng, { classes: classRange = [2, 5], families: familyRange = [4, 10] } = {}) => {
  const { store } = env;
  const classes = [];
  const classCount = rng.range(classRange[0], classRange[1]);
  for (let i = 0; i < classCount; i += 1) {
    classes.push(await store.createClass({
      value: randomClassValue(rng, { capacity: rng.pick([null, 40]) }), actor: 'owner:test'
    }));
  }
  const familyCount = rng.range(familyRange[0], familyRange[1]);
  const students = [];
  const enrollments = [];
  for (let f = 0; f < familyCount; f += 1) {
    const email = `fam${f}-${uid('')}@example.com`.replace(/_/g, '');
    const kids = rng.range(1, 3);
    for (let k = 0; k < kids; k += 1) {
      const studentId = `stu${f}k${k}${uid('')}`.replace(/_/g, '');
      students.push({ id: studentId, name: `Kid ${f}-${k}`, email });
      const enrolledIn = rng.shuffle(classes).slice(0, rng.range(1, Math.min(2, classes.length)));
      for (const cls of enrolledIn) {
        const res = await store.enrollStudent({
          classId: cls.id, studentId, studentName: `Kid ${f}-${k}`, familyEmail: email, source: 'admin',
          actor: 'owner:test', startDate: cls.startDate > '2026-10-12' ? cls.startDate : '2026-10-12',
          billingEnabled: rng.chance(0.85), schoolYear: '2026-27'
        });
        enrollments.push(res.enrollment);
      }
    }
  }
  return { classes, enrollments, students };
};

module.exports = { buildBillingWorld };
