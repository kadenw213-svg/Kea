// Recorded pages for the class sync's tests: a D2L class site's answers for the stored School profile's class
// (BIO1112, org unit 100001), in the shapes D2L's API sends, and a plain course website for the general reader.
// Stand-in data: no real class, person or school. Times are written in this PC's own time zone, as a site's are read.
'use strict';

const HOME = 'https://classes.example.edu/d2l/home';
const OU = '100001';
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

/** What each address answers. `o.quiz2`: Online Quiz 2's due day (a test moves it); `o.refuse`: areas answering 403. */
function d2l(o = {}) {
  const quiz2 = o.quiz2 || at(2026, 9, 20, 23, 59);
  const areas = {
    news: [{ Id: 501, Title: 'Welcome to General Biology II', StartDate: at(2026, 8, 24, 9), Body: { Html: '<p>Read the <b>syllabus</b> before the first lab.</p>' }, Attachments: [] }, { Id: 502, Title: 'Hidden draft', IsHidden: true, Body: { Text: 'x' } }],
    dropbox: [
      {
        Id: 701,
        Name: 'Lab Report 1: Evidence of Evolution',
        DueDate: at(2026, 9, 17, 23, 59),
        CustomInstructions: { Html: '<p>Write up the fossil lab. Two pages.</p>' },
        Availability: { StartDate: at(2026, 9, 3, 8), EndDate: at(2026, 9, 19, 23, 59) },
        Assessment: { ScoreDenominator: 50, Rubrics: [{ Name: 'Lab report rubric', CriteriaGroups: [{ Criteria: [{ Name: 'Methods', Cells: [{ Points: 10, Description: { Text: 'Complete and repeatable' } }, { Points: 5, Description: { Text: 'Partly described' } }] }] }] }] },
        Attachments: [{ FileName: 'lab1-template.docx', FileId: 9 }]
      }
    ],
    quizzes: { Objects: [{ QuizId: 801, Name: 'Online Quiz 1', DueDate: at(2026, 9, 10, 23, 59), StartDate: at(2026, 9, 7, 8), EndDate: at(2026, 9, 10, 23, 59), Description: { Text: { Html: '' } } }, { QuizId: 802, Name: 'Online Quiz 2', DueDate: quiz2, EndDate: quiz2 }], Next: null },
    discussions: [{ ForumId: 31, Name: 'Weekly discussion' }],
    'discussions/31': [{ TopicId: 3101, Name: 'Speciation in the news', DueDate: null, EndDate: at(2026, 9, 12, 23, 59), ScoreOutOf: 10, Description: { Html: '<p>Post one article.</p>' } }],
    calendar: [
      { CalendarEventId: 9001, Title: 'Midterm Exam', StartDateTime: at(2026, 10, 15, 10), EndDateTime: at(2026, 10, 15, 11, 30), Description: '' },
      { CalendarEventId: 9002, Title: 'Lecture: Evolution of Populations', StartDateTime: at(2026, 9, 1, 10), EndDateTime: at(2026, 9, 1, 11), Description: '' },
      { CalendarEventId: 9003, Title: 'Lecture: Speciation', StartDateTime: at(2026, 9, 8, 10), EndDateTime: at(2026, 9, 8, 11), Description: '' },
      { CalendarEventId: 9004, Title: 'Lab: Evidence of Evolution', StartDateTime: at(2026, 9, 3, 13), EndDateTime: at(2026, 9, 3, 15), Description: '' }
    ],
    content: {
      Modules: [
        { Title: 'Start here', Topics: [{ TopicId: 4001, Title: 'Course schedule', Url: `/d2l/le/content/${OU}/viewContent/4001/View`, TypeIdentifier: 'File', LastModifiedDate: at(2026, 8, 20) }, { TopicId: 4002, Title: 'Syllabus (PDF)', Url: `/content/enforced/${OU}/syllabus.pdf`, TypeIdentifier: 'File', LastModifiedDate: at(2026, 8, 20) }], Modules: [] },
        { Title: 'Hidden', IsHidden: true, Topics: [{ TopicId: 4999, Title: 'Answer key' }] }
      ]
    },
    grades: [{ GradeObjectIdentifier: 61, GradeObjectName: 'Online Quiz 1', DisplayedGrade: '9 / 10', PointsNumerator: 9, PointsDenominator: 10, GradeObjectTypeName: 'Numeric' }],
    final: { DisplayedGrade: '90 %' }
  };
  const pages = {
    [`/d2l/le/content/${OU}/viewContent/4001/View`]: { title: 'Course schedule', text: 'Course schedule\nOctober 30, 2026: Last day to withdraw from the course\nBring your lab coat every week.' },
    [`/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${OU}`]: { title: 'Quizzes', text: `Quizzes\nOnline Quiz 1 due September 10, 2026 11:59 PM\nOnline Quiz 2 due September 20, 2026 11:59 PM` }
  };
  const asked = [];
  const opened = [];
  const refuse = new Set(o.refuse || []);
  const t = {
    home: HOME,
    platform: 'd2l',
    asked,
    opened,
    async getJson(rel) {
      asked.push(rel);
      const u = new URL(rel, HOME);
      if (u.pathname === '/d2l/api/versions/') return { status: 200, data: [{ ProductCode: 'le', LatestVersion: '1.80' }, { ProductCode: 'lp', LatestVersion: '1.50' }] };
      if (/\/enrollments\/myenrollments\//.test(u.pathname)) return { status: 200, data: { Items: [{ OrgUnit: { Id: Number(OU), Code: 'BIO1112', Name: 'General Biology II' }, Access: { CanAccess: true } }], PagingInfo: { HasMoreItems: false } } };
      const m = /^\/d2l\/api\/le\/[\d.]+\/(\d+)\/(.+)$/.exec(u.pathname);
      if (!m || m[1] !== OU) return { status: 404, data: null };
      const area = /^news\//.test(m[2]) ? 'news' : /^dropbox\/folders\//.test(m[2]) ? 'dropbox' : /^quizzes\//.test(m[2]) ? 'quizzes' : /^discussions\/forums\/$/.test(m[2]) ? 'discussions' : /^discussions\/forums\/31\/topics\//.test(m[2]) ? 'discussions/31' : /^calendar\//.test(m[2]) ? 'calendar' : /^content\/toc/.test(m[2]) ? 'content' : /^grades\/final\//.test(m[2]) ? 'final' : /^grades\//.test(m[2]) ? 'grades' : '';
      if (!area) return { status: 404, data: null };
      if (refuse.has(area)) return { status: 403, data: null };
      if (o.fail === area) throw Object.assign(new Error('the class site answered 500'), { status: 500 });
      return { status: 200, data: JSON.parse(JSON.stringify(areas[area])) };
    },
    async open(url) {
      const u = new URL(url, HOME);
      opened.push(u.pathname + u.search);
      const p = pages[u.pathname + u.search];
      return p ? { ...p, url: u.href, links: [] } : null;
    }
  };
  return { t, areas, cls: { ou: OU, code: 'BIO1112', name: 'General Biology II', term: { year: 2026, from: '2026-08-24', to: '2026-12-12' } } };
}

/** A plain course website: a class page linking to its schedule and to somewhere else. */
function website() {
  const base = 'https://courses.example.org/hist210';
  const pages = {
    [base]: { title: 'HIST 210: Modern Europe', text: 'HIST 210 Modern Europe\nOffice hours by appointment.', links: [{ text: 'Schedule and due dates', url: `${base}/schedule` }, { text: 'Department', url: 'https://www.example.org/history' }, { text: 'Campus map', url: `${base}/map` }] },
    [`${base}/schedule`]: { title: 'Schedule', text: 'Schedule\nSeptember 14, 2026: Essay 1 due\nOctober 5, 2026: Midterm Exam\nNovember 2, 2026: Essay 2 due', links: [] }
  };
  const opened = [];
  return {
    opened,
    cls: { ou: 'hist210', code: 'HIST210', name: 'Modern Europe', url: base, term: { year: 2026 } },
    t: { home: base, platform: '', open: async (url) => (opened.push(url), pages[url] ? { ...pages[url], url } : null) }
  };
}

module.exports = { d2l, website, HOME, OU, at };
