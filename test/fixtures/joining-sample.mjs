// SAMPLE DATA, for tests and tools/joining-preview.mjs only: a made-up FAMUS date at a made-up hospital. Never seeded,
// never on the website. The real content is in migration 0025 and in the console.
export const SAMPLE = {
  course: { slug: 'sample-famus', title: 'Sample FAMUS Course', status: 'open', price: 375, registration: '08:45', end: '16:30', cpdHours: 6, sessions: [], dates: [{ date: '2030-06-10', venue: 'Sample General Hospital', city: 'Sampleton', address: 'Example Street, Sampleton ZZ1 1ZZ', capacity: 12, price: 375, stripeLink: 'x', stripePaymentLink: 'plink_sample' }] },
  venue: {
    label: 'Sample General Hospital', name: 'Sample Training Suite', address: 'Sample General Hospital, Example Street, Sampleton ZZ1 1ZZ',
    by_car: 'Use car park S. It costs £5 for the day.', by_train: 'Sampleton station is a ten minute walk away.',
    finding_title: 'Finding the Sample Training Suite', finding: 'Take the lift to level 2 and turn left.', phone: '+44 7700 900111',
  },
  type: {
    title: 'Sample FAMUS Course',
    programme: '08:45 Registration and coffee\n09:15 Lung: talk and scanning\n11:00 Heart: talk and scanning\n12:30 Lunch\n13:15 Abdomen and leg veins\n16:30 Close',
    reading: '', experience: 'You should already have some ultrasound experience.', bring: 'Please bring your phone and your FAMUS logbook.',
    scanning: 'Lunch is provided. You will scan the lungs, heart, abdomen and leg veins of healthy volunteers.', after: '',
  },
  date: { registration: '08:45', start: '09:15', finish: '16:30', programme: '', note: '', pack_id: '' },
};
