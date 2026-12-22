/**
 * 2.8.3 以前的字典用這些固定句型套單字當例句（例如「Professor Interests delivered…」），
 * 並存進使用者的生字本快取。現在不再產生，這裡只用來辨認並隱藏舊的假例句。
 */
const LEGACY_TEMPLATES = [
  "Researchers at {word} announced a major scientific discovery today.",
  "She completed her graduate studies at {word} with top honors.",
  "The professor from {word} shared key insights during the radio interview.",
  "Professor {word} delivered an insightful address during the symposium.",
  "The historic library was founded by the {word} family in the nineteenth century.",
  "Dr. {word} answered questions from listeners during the live broadcast.",
  "The news team traveled to {word} to report on local community developments.",
  "Residents across {word} participated in the annual civic forum.",
  "Traffic reports advised drivers to exercise caution regarding the {word}.",
  "Emergency personnel were dispatched to manage the situation involving the {word}.",
  "The local transit authority updated guidelines concerning {word} safety.",
  "Legal analysts examined how the court's ruling impacts {word} across the region.",
  "Authorities held a press conference to provide clear details on the {word}.",
  "Economists discussed the broader market implications surrounding {word} today.",
  "Investors closely watched financial indicators related to {word} this morning.",
  "Meteorologists noted that {word} will play a key role in regional weather patterns.",
  "The seasonal forecast highlights expected changes in {word} over coming weeks.",
  "The news anchor delivered a {word} summary of today's top headlines.",
  "Finding a {word} solution remains the primary focus for city planners.",
  "Community members shared {word} feedback during the public hearing.",
  "The morning broadcast provided several {word} perspectives on the topic.",
  "Her {word} contributions to the project were recognized by the committee.",
  "The spokesperson {word} addressed each question raised by the press.",
  "The transit system operated {word} throughout the morning rush hour.",
  "City officials responded {word} to ensure community safety.",
  "The host {word} summarized the main takeaways of the interview.",
  "Authorities {word} the updated safety guidelines to the public today.",
  "The committee {word} key recommendations following extensive review.",
  "Journalists {word} on the ongoing developments from the field.",
  "The strategic plan was positively {word} by regional leaders.",
  "Reporters are actively {word} the developing community story.",
  "The team has spent months {word} sustainable solutions for residents.",
  "Analysts are closely {word} changes across the local economy.",
  "Broadcasters were {word} live updates as the briefing concluded.",
  "Radio hosts often {word} essential guidance for morning commuters.",
  "Organizations are collaborating to {word} effective new programs.",
  "Officials plan to {word} key strategies in the upcoming quarter.",
  "Listeners are invited to {word} during the open discussion segment.",
  "Recent {word} have attracted significant public interest across the region.",
  "Officials reviewed several critical {word} during the morning briefing.",
  "Analysts are tracking how these {word} will influence community life.",
  "New policies regarding {word} will take effect starting next month.",
  "Community groups organized discussions around the challenges of {word}.",
  "Recent coverage highlighted new developments regarding {word}.",
  "Experts shared valuable insights on {word} during the panel interview.",
  "A comprehensive assessment of {word} was presented to local leaders.",
  "Community interest in {word} has grown considerably this year.",
  "Finding an innovative approach to {word} is vital for long-term progress.",
  "Our radio station frequently explores important topics related to {word}.",
  "Listeners sent in comments discussing the impact of {word}.",
];

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LEGACY_PATTERNS = LEGACY_TEMPLATES.map(
  (template) => new RegExp(`^${template.split('{word}').map(escapeRegExp).join("[\\w'’-]+")}$`)
);

/** 舊版套句型產生的例句回傳空字串，其他原樣回傳。 */
export function dropLegacyExample(example?: string): string {
  const text = (example || '').trim();
  return LEGACY_PATTERNS.some((pattern) => pattern.test(text)) ? '' : text;
}
