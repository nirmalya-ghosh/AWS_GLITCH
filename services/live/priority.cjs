// Multinomial naive Bayes, trained on fictional event-work descriptions.
// No receipt bytes, user identities or submission timestamps enter the classifier.
const examples = {
  essential: [
    "mandatory venue safety permit emergency medical supplies",
    "accessibility ramp wheelchair interpreter safety compliance",
    "first aid emergency security required insurance",
    "mandatory registration fee exam entry essential transport",
    "critical equipment repair required for event to proceed",
  ],
  operational: [
    "workshop supplies materials printing tickets",
    "stage materials audio equipment rental",
    "participant meals food water transport",
    "speaker travel accommodation technical equipment",
    "training supplies poster printing workshop materials",
  ],
  optional: [
    "optional souvenirs merchandise gifts",
    "decorations balloons flowers banners",
    "promotional social media photo booth",
    "celebration prizes trophies giveaways",
    "premium upgrade branded shirts optional gifts",
  ],
};
const words = (text) => text.toLowerCase().match(/[a-z]+/g) || [];
const vocabulary = new Set(Object.values(examples).flat().flatMap(words));
const models = Object.entries(examples).map(([label, docs]) => {
  const counts = new Map(),
    tokens = docs.flatMap(words);
  for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1);
  return { label, counts, total: tokens.length };
});
function rankWork(claims, remaining, now = Date.now()) {
  const ranked = claims
    .filter((c) => c.status === "Pending")
    .map((c) => {
      const tokens = words(c.title + " " + (c.purpose || "")).filter((t) =>
        vocabulary.has(t),
      );
      const beliefs = models.map((m) =>
        tokens.reduce(
          (sum, t) =>
            sum +
            Math.log(
              ((m.counts.get(t) || 0) + 1) / (m.total + vocabulary.size),
            ),
          0,
        ),
      );
      const max = Math.max(...beliefs),
        weights = beliefs.map((n) => Math.exp(n - max)),
        total = weights.reduce((a, b) => a + b);
      const severity = Math.round(
        (65 * weights[0] + 35 * weights[1] + 5 * weights[2]) / total,
      );
      const days = c.deadline
        ? Math.ceil((Date.parse(c.deadline + "T23:59:59Z") - now) / 86400000)
        : Infinity;
      const urgency = days <= 2 ? 30 : days <= 7 ? 20 : days <= 30 ? 8 : 0;
      const label = tokens.length
        ? models[beliefs.indexOf(max)].label
        : "unclassified";
      return {
        id: c.id,
        eventId: c.PK.slice(6),
        title: c.title,
        amountPaise: c.amountPaise,
        score: severity + urgency,
        label,
        reason:
          label +
          " work · " +
          (c.deadline ? "due " + c.deadline : "no deadline supplied"),
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.amountPaise - b.amountPaise ||
        a.id.localeCompare(b.id),
    );
  let available = remaining;
  return ranked.map((row) => {
    const fund = row.amountPaise <= available;
    if (fund) available -= row.amountPaise;
    return { ...row, fund };
  });
}
module.exports = { rankWork };
