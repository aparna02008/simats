module.exports = {
  requirements: [
    {
      id: 1, owner: "Priya", title: "Logo for my bakery startup", category: "Design",
      description: "Need a modern minimal logo for a home bakery brand, warm colors, usable on packaging and Instagram.",
      budget: 2000, deadlineDays: 4,
      checklist: ["Vector files", "2 revisions", "Commercial license"],
      status: "open", shortlist: [], selected: null,
      offers: [
        { id: 1, provider: "PixelNest", price: 1800, days: 4, message: "Clean modern logo with warm palette.", answers: { "Vector files": false, "2 revisions": false, "Commercial license": false } },
        { id: 2, provider: "Studio Kavya", price: 2400, days: 3, message: "Minimal bakery logo for packaging and Instagram, warm colors.", answers: { "Vector files": true, "2 revisions": true, "Commercial license": true } },
        { id: 3, provider: "QuickLogo Co", price: 1200, days: 2, message: "Fast logo from templates.", answers: { "Vector files": false, "2 revisions": false, "Commercial license": true } },
        { id: 4, provider: "Ravi Designs", price: 2000, days: 4, message: "Modern minimal brand logo, packaging ready, warm tones.", answers: { "Vector files": true, "2 revisions": true, "Commercial license": false } },
        { id: 5, provider: "BrandBox", price: 2600, days: 6, message: "Premium identity design.", answers: { "Vector files": true, "2 revisions": true, "Commercial license": true } }
      ]
    },
    {
      id: 2, owner: "Priya", title: "Maths tutor for Class 10 board prep", category: "Tutoring",
      description: "Weekly maths tutoring for Class 10 board exam preparation, evenings preferred.",
      budget: 4000, deadlineDays: 7,
      checklist: ["Free trial class", "Weekly progress report"],
      status: "open", shortlist: [], selected: null,
      offers: [
        { id: 1, provider: "Anita Sharma", price: 3500, days: 3, message: "Experienced maths tutor for Class 10 board exam, evening slots.", answers: { "Free trial class": true, "Weekly progress report": true } }
      ]
    },
    {
      id: 3, owner: "Arjun", title: "Fix leaking kitchen tap", category: "Home repair",
      description: "Kitchen tap leaking, needs repair or replacement this week.",
      budget: 800, deadlineDays: 2,
      checklist: ["Spare parts included", "7-day warranty"],
      status: "open", shortlist: [], selected: null, offers: []
    }
  ]
};
