use std::collections::{BTreeMap, BTreeSet, HashMap};

use crate::{
    discovery::{ReviewLinks, review_links},
    importer::{identity_keys, metadata_identity_keys},
    model::{EpochNode, WorkspaceSnapshot},
};

const STOP: &[&str] = &[
    "a", "an", "the", "and", "or", "for", "of", "at", "as", "in", "on", "to", "by", "with", "from",
    "that", "this", "into", "through", "over", "under", "about", "after", "before", "between",
    "without", "within", "their", "there", "which", "were", "was", "are", "has", "have", "had",
    "not", "but", "its", "they", "them", "then", "than", "when", "where", "what", "who", "how",
    "her", "his", "she", "him", "one", "two", "also", "same", "later", "used", "using", "each",
    "both", "other", "s", "t", "says", "said", "records", "record", "lists", "list", "named",
    "name",
];

fn word(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if !lower.is_ascii() {
        return lower;
    }
    if lower.len() > 5 && lower.ends_with("ies") {
        return format!("{}y", &lower[..lower.len() - 3]);
    }
    for ending in ["ing", "ed"] {
        if lower.len() > ending.len() + 4 && lower.ends_with(ending) {
            let stem = &lower[..lower.len() - ending.len()];
            let bytes = stem.as_bytes();
            if bytes.len() > 2
                && bytes[bytes.len() - 1] == bytes[bytes.len() - 2]
                && !stem.ends_with("ss")
            {
                return stem[..stem.len() - 1].to_owned();
            }
            return stem.to_owned();
        }
    }
    if lower.len() > 4
        && lower.ends_with('s')
        && !["ss", "us", "is", "ics"]
            .iter()
            .any(|ending| lower.ends_with(ending))
    {
        return lower[..lower.len() - 1].to_owned();
    }
    lower
}

pub fn index_term(raw: &str) -> Option<String> {
    let token = word(raw);
    let mixed = token.chars().any(|c| c.is_alphabetic()) && token.chars().any(|c| c.is_numeric());
    ((!STOP.contains(&token.as_str())
        && token.chars().count() >= 3
        && !token.chars().all(|c| c.is_numeric()))
        || mixed)
        .then_some(token)
}

const NAME: u8 = 1;
const BODY: u8 = 2;
const PHRASE: u8 = 4;
const CODE: u8 = 8;
const PROPER: u8 = 16;
const CITATION: u8 = 32;

const COUNTS: [&str; 12] = [
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
    "twelve",
];

fn count_word(token: &str) -> Option<u8> {
    COUNTS
        .iter()
        .position(|word| token.eq_ignore_ascii_case(word))
        .map(|i| i as u8 + 1)
}

// A written 12-hour reading without a meridiem has two possibilities.
// Keep it distinct from an explicit 24-hour reading. Never assign a date.
#[derive(Default)]
struct ClockHints {
    numeric: BTreeSet<u16>,
    written: BTreeSet<u16>,
}

impl ClockHints {
    fn extract(text: &str) -> Self {
        let words: Vec<_> = text
            .split_whitespace()
            .take(128)
            .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
            .collect();
        let mut hints = Self::default();
        // Only compare ambiguous written times with plain numeric times.
        // Explicit meridiems require a full timestamp comparison.
        if words
            .iter()
            .any(|w| matches!(w.to_ascii_lowercase().as_str(), "am" | "pm" | "a.m" | "p.m"))
        {
            return hints;
        }
        for (i, token) in words.iter().enumerate() {
            if let Some((h, m)) = token.split_once(':') {
                if h.len() <= 2 && m.len() == 2 && m.bytes().all(|b| b.is_ascii_digit()) {
                    if let (Ok(h @ 0..=23), Ok(m @ 0..=59)) = (h.parse::<u16>(), m.parse::<u16>()) {
                        hints.numeric.insert(h * 60 + m);
                    }
                }
            } else if token.eq_ignore_ascii_case("at") {
                if let Some(hour) = words.get(i + 1).and_then(|w| count_word(w)) {
                    let minute = match words.get(i + 2).map(|s| s.to_ascii_lowercase()).as_deref() {
                        Some("fifteen") => 15,
                        Some("thirty") => 30,
                        Some("forty-five") => 45,
                        _ => continue,
                    };
                    hints.written.insert(u16::from(hour % 12) * 60 + minute);
                }
            }
            if hints.numeric.len() + hints.written.len() >= 8 {
                break;
            }
        }
        hints
    }

    fn near_written(&self, other: &Self) -> bool {
        self.numeric.iter().any(|time| {
            other
                .written
                .iter()
                .any(|reading| (time % 720).abs_diff(*reading) <= 15)
        })
    }
}

#[derive(Default)]
pub struct Profile {
    links: ReviewLinks,
    repeated_title: bool,
    competing_title: bool,
    clocks: ClockHints,
    quantities: BTreeSet<(u8, String)>,
    short_forms: BTreeSet<String>,
    numbers: BTreeSet<u16>,
    discovery: bool,
    terms: BTreeMap<String, u8>,
    tags: BTreeSet<String>,
    names: BTreeSet<String>,
    year: Option<i32>,
    kind: String,
    title: String,
    citation: String,
    identifiers: std::collections::HashSet<String>,
    neighbors: Vec<usize>,
    end: Option<i32>,
}

impl Profile {
    pub fn new(node: &EpochNode) -> Self {
        let mut profile = Self {
            tags: node
                .tags
                .iter()
                .map(|t| t.trim().to_lowercase())
                .filter(|t| !t.is_empty())
                .collect(),
            names: identity_keys(node).into_iter().collect(),
            year: node.year_start,
            kind: node.kind.clone(),
            title: crate::importer::normalize(&node.title),
            end: node.year_end,
            identifiers: metadata_identity_keys(node),
            citation: node
                .metadata
                .get("citation")
                .and_then(|v| v.as_str())
                .map(crate::importer::normalize)
                .unwrap_or_default(),
            ..Default::default()
        };
        for name in std::iter::once(&node.title).chain(&node.aliases) {
            // Ignore articles and punctuation when detecting ambiguous repeated names.
            let words = name
                .split(|c: char| !c.is_alphanumeric())
                .filter_map(index_term)
                .collect::<Vec<_>>();
            if !words.is_empty() {
                profile.names.insert(words.join(" "));
            }
            profile.add_text(name, NAME);
        }
        profile.add_text(&node.description, BODY);
        if let Some(citation) = node.metadata.get("citation").and_then(|v| v.as_str()) {
            profile.add_text(citation, CITATION);
        }
        profile
    }

    fn add_text(&mut self, text: &str, field: u8) {
        let mut previous: Option<(String, bool)> = None;
        for raw in text
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
        {
            let token = word(raw);
            if STOP.contains(&token.as_str()) {
                previous = None;
                continue;
            }
            let number = token.chars().all(|c| c.is_numeric());
            let short = token.chars().count() <= 2;
            let is_code = token.chars().any(|c| c.is_ascii_digit()) && !number;
            if (!short && !number) || is_code {
                let proper = raw.chars().next().is_some_and(|c| c.is_uppercase());
                *self.terms.entry(token.clone()).or_default() |=
                    field | if is_code { CODE } else { 0 } | if proper { PROPER } else { 0 };
            }
            if let Some((prior, prior_code)) = &previous {
                // A short or numeric identifier is meaningful attached to its noun or unit.
                // Keep order, so a shelf mark cannot be matched by its number alone.
                let code = number
                    || is_code
                    || *prior_code
                    || (short && raw.chars().all(|c| c.is_ascii_uppercase()));
                let term = format!("{prior} {token}");
                *self.terms.entry(term).or_default() |=
                    field | PHRASE | if code { CODE } else { 0 };
            }
            previous = Some((token, number || is_code));
        }
    }
}

pub struct ConnectionScorer {
    entries: HashMap<String, Profile>,
    weights: HashMap<String, f64>,
    tag_weights: HashMap<String, f64>,
    word_weights: HashMap<String, f64>,
}

fn weights(counts: HashMap<String, usize>, total: usize) -> HashMap<String, f64> {
    let n = total.max(6) as f64;
    counts
        .into_iter()
        .map(|(term, count)| {
            let proportion = count as f64 / n;
            let weight = if total >= 8 && proportion > 0.55 {
                0.0
            } else {
                (((n + 1.0) / (count as f64 + 1.0)).ln() / ((n + 1.0) / 2.0).ln()).clamp(0.0, 1.0)
            };
            (term, weight)
        })
        .collect()
}

// A common third record can corroborate weak wording. Index only uncommon
// description terms with small posting lists and keep at most six neighbors.
// This bounds work in broad collections and makes the signal auditable.
fn attach_neighbors(entries: &mut HashMap<String, Profile>, counts: &HashMap<String, usize>) {
    let mut ids: Vec<_> = entries.keys().cloned().collect();
    ids.sort_unstable();
    let cap = (ids.len() / 3).clamp(3, 16);
    let evidence = |p: &Profile| {
        let mut selected: Vec<_> = p
            .terms
            .iter()
            .filter(|(term, flags)| {
                **flags & BODY != 0 && **flags & PHRASE == 0 && (2..=cap).contains(&counts[*term])
            })
            .map(|(term, _)| (counts[term], term.clone()))
            .collect();
        selected.sort_unstable();
        selected.truncate(12);
        selected
    };
    let words: Vec<_> = ids.iter().map(|id| evidence(&entries[id])).collect();
    let mut posting: HashMap<&str, Vec<usize>> = HashMap::new();
    for (id, terms) in words.iter().enumerate() {
        for (_, term) in terms {
            posting.entry(term).or_default().push(id);
        }
    }
    let neighbors: Vec<_> = words
        .iter()
        .enumerate()
        .map(|(id, terms)| {
            let mut common: HashMap<usize, usize> = HashMap::new();
            for (_, term) in terms {
                for &other in &posting[term.as_str()] {
                    if other != id {
                        *common.entry(other).or_default() += 1;
                    }
                }
            }
            let mut related: Vec<_> = common
                .into_iter()
                .filter(|(other, n)| {
                    *n >= 2
                        && entries[&ids[id]]
                            .names
                            .is_disjoint(&entries[&ids[*other]].names)
                })
                .collect();
            related.sort_unstable_by_key(|(other, n)| (std::cmp::Reverse(*n), *other));
            related
                .into_iter()
                .take(6)
                .map(|(id, _)| id)
                .collect::<Vec<_>>()
        })
        .collect();
    for (id, neighbors) in ids.into_iter().zip(neighbors) {
        entries.get_mut(&id).expect("indexed profile").neighbors = neighbors;
    }
}

impl ConnectionScorer {
    pub fn new<'a>(nodes: impl Iterator<Item = &'a EpochNode>) -> Self {
        let mut entries = HashMap::new();
        let (mut terms, mut tags) = (HashMap::new(), HashMap::new());
        for node in nodes {
            let entry = Profile::new(node);
            for term in entry.terms.keys() {
                *terms.entry(term.clone()).or_default() += 1;
            }
            for tag in &entry.tags {
                *tags.entry(tag.clone()).or_default() += 1;
            }
            entries.insert(node.id.clone(), entry);
        }
        attach_neighbors(&mut entries, &terms);
        let n = entries.len();
        let weights_by_term = weights(terms, n);
        let word_weights = weights_by_term
            .iter()
            .filter(|(term, _)| !term.contains(' '))
            .map(|(term, weight)| (term.clone(), weight.powf(1.35)))
            .collect();
        Self {
            entries,
            weights: weights_by_term,
            tag_weights: weights(tags, n),
            word_weights,
        }
    }

    pub fn for_discovery(snapshot: &WorkspaceSnapshot) -> Self {
        let mut scorer = Self::new(snapshot.nodes.iter());
        let mut titles = HashMap::new();
        for p in scorer.entries.values() {
            for name in &p.names {
                *titles.entry(name.clone()).or_insert(0usize) += 1;
            }
        }
        // Preserve the ordinary import vocabulary. Three-letter nouns with a
        // plural suffix and standalone numbers get a separate, local check.
        for node in &snapshot.nodes {
            let profile = scorer.entries.get_mut(&node.id).expect("indexed profile");
            profile.clocks = ClockHints::extract(&node.description);
            let mut count = None;
            for raw in node
                .description
                .split(|ch: char| !ch.is_alphanumeric())
                .take(128)
            {
                // Retain small written counts together with their unit even
                // when the bare count is a stop word in the text index.
                if let Some(n) = count {
                    if let Some(unit) = index_term(raw) {
                        profile.quantities.insert((n, unit));
                    }
                }
                count = count_word(raw)
                    .or_else(|| raw.parse::<u8>().ok().filter(|n| (1..=12).contains(n)));
                if (2..=3).contains(&raw.len()) && !raw.starts_with('0') {
                    if let Ok(n) = raw.parse::<u16>() {
                        profile.numbers.insert(n);
                    }
                } else if raw.len() == 4 && raw.bytes().all(|ch| ch.is_ascii_alphabetic()) {
                    let lower = raw.to_ascii_lowercase();
                    if lower.ends_with('s')
                        && !lower.ends_with("ss")
                        && !lower.ends_with("us")
                        && !STOP.contains(&lower.as_str())
                    {
                        if let Some(stem) = index_term(&lower[..3]) {
                            profile.short_forms.insert(stem);
                        }
                    }
                }
            }
        }
        let mut context = review_links(snapshot);
        for (id, p) in &mut scorer.entries {
            p.discovery = true;
            p.links = context.remove(id.as_str()).unwrap_or_default();
            p.repeated_title = titles.get(&p.title).is_some_and(|n| *n > 1);
        }
        // A namesake in an unrelated series should not inherit credit from
        // a different record with that title tied to the dispute.
        let connected: BTreeSet<_> = scorer
            .entries
            .values()
            .filter(|p| p.repeated_title && !p.links.topics.is_empty())
            .map(|p| p.title.clone())
            .collect();
        for p in scorer.entries.values_mut() {
            p.competing_title = p.links.topics.is_empty() && connected.contains(&p.title);
        }
        // A series of near-identical catalogue entries can otherwise occupy
        // the queue on the strength of the same formula repeated dozens of times.
        if snapshot.nodes.len() >= 128 {
            for table in [
                &mut scorer.word_weights,
                &mut scorer.weights,
                &mut scorer.tag_weights,
            ] {
                for weight in table.values_mut() {
                    *weight *= (*weight / 0.65).min(1.0);
                }
            }
        }
        scorer
    }

    pub fn score(&self, left: &EpochNode, right: &EpochNode) -> (f64, String) {
        self.compare(&self.entries[&left.id], &self.entries[&right.id])
    }

    pub fn score_incoming(&self, incoming: &Profile, existing: &EpochNode) -> (f64, String) {
        self.compare(incoming, &self.entries[&existing.id])
    }

    fn compare(&self, left: &Profile, right: &Profile) -> (f64, String) {
        let (small, large) = if left.terms.len() <= right.terms.len() {
            (&left.terms, &right.terms)
        } else {
            (&right.terms, &left.terms)
        };
        let shared_identifier = !left.identifiers.is_disjoint(&right.identifiers);
        let shared_name = !left.names.is_disjoint(&right.names);
        let shared_citation = !left.citation.is_empty() && left.citation == right.citation;
        let ambiguous_name = shared_name && !shared_identifier;
        let mut independent_body_terms = 0;
        let mut description_match = false;
        let mut body_code = false;
        let mut specific_body = false;
        let mut words = [(0.0, ""); 4];
        let mut phrase = (0.0, "");
        for (term, &a) in small {
            let Some(&b) = large.get(term) else { continue };
            let weight = self.weights.get(term).copied().unwrap_or(0.0);
            if weight == 0.0 {
                continue;
            }
            let both_names = a & b & NAME != 0;
            let both_bodies = a & b & BODY != 0;
            let citation_only = (a | b) & (NAME | BODY) == 0;
            if citation_only
                || (ambiguous_name && both_names)
                || (shared_citation && (a & (BODY | NAME) == 0 || b & (BODY | NAME) == 0))
            {
                continue;
            }
            if both_bodies && (a | b) & (NAME | PHRASE) == 0 && weight >= 0.4 {
                independent_body_terms += 1;
                body_code |= left.discovery && a & b & CODE != 0;
            }
            if a & PHRASE == 0 && (a | b) & BODY != 0 && !both_names && weight >= 0.4 {
                description_match = true;
                // When a title has several possible owners, require a match
                // independent of that title on the ambiguous side.
                let (x, y) = if left.terms.len() <= right.terms.len() {
                    (a, b)
                } else {
                    (b, a)
                };
                let supports = |p: &Profile, flags: u8| {
                    !p.repeated_title
                        || !p.links.testimony.is_empty()
                        || (flags & BODY != 0 && flags & NAME == 0)
                };
                specific_body |= supports(left, x) && supports(right, y);
            }
            let cross_citation =
                (a | b) & CITATION != 0 && (a & (BODY | NAME) == 0 || b & (BODY | NAME) == 0);
            let in_body = (a | b) & BODY != 0;
            let code = (a | b) & CODE != 0;
            if a & PHRASE != 0 {
                let importance = if cross_citation {
                    if code { 0.56 } else { 0.30 }
                } else if code && in_body && !both_names {
                    0.50
                } else if both_names || !in_body {
                    0.045
                } else {
                    0.25
                };
                if importance * weight > phrase.0 {
                    phrase = (importance * weight, term);
                }
            } else {
                let importance = if cross_citation {
                    if code { 0.62 } else { 0.30 }
                } else if code {
                    0.60
                } else if both_names || !in_body {
                    0.10
                } else if !both_bodies {
                    0.24
                } else {
                    0.47
                };
                let proper = if !both_names && a & b & PROPER != 0 {
                    0.075
                } else {
                    0.0
                };
                let value = (importance + proper) * self.word_weights[term];
                if let Some(i) = words.iter().position(|x| value > x.0) {
                    words[i..].rotate_right(1);
                    words[i] = (value, term);
                }
            }
        }
        // Repeated numbered series often match on a phrase and tag even
        // when none of the individual terms distinguish the records.
        let template = left.discovery && words[0].0 < 0.15 && !shared_identifier;
        if template {
            phrase.0 *= 0.25;
        }
        let lexical =
            words[0].0 + words[1].0 * 0.92 + words[2].0 * 0.72 + words[3].0 * 0.50 + phrase.0;
        let shared_tag = left.tags.intersection(&right.tags).max_by(|a, b| {
            self.tag_weights[*a]
                .total_cmp(&self.tag_weights[*b])
                .then(b.cmp(a))
        });
        let tag = shared_tag
            .map(|s| self.tag_weights[s] * 0.21)
            .unwrap_or(0.0);
        let compatible_years = left.year.zip(right.year).is_some_and(|(a, b)| {
            a <= right.end.unwrap_or(b).saturating_add(5)
                && b <= left.end.unwrap_or(a).saturating_add(5)
        });
        let identity = if shared_identifier { 0.72 } else { 0.0 };
        let time = if compatible_years { 0.025 } else { 0.0 };
        let before_person = |person: &Profile, record: &Profile| {
            person.kind == "person"
                && person.end.is_some()
                && person
                    .year
                    .zip(record.end.or(record.year))
                    .is_some_and(|(start, end)| end < start)
        };
        let outside_span = before_person(left, right) || before_person(right, left);
        // Repeated titles and catalogue references are weak evidence for a new
        // connection. Independent description terms can restore corroboration.
        let ambiguous = ambiguous_name || shared_citation;
        let corroboration = if ambiguous_name {
            (0.16 + 0.075 * independent_body_terms.min(12) as f64).min(1.0)
        } else if shared_citation {
            (0.56 + 0.09 * independent_body_terms.min(5) as f64).min(1.0)
        } else {
            1.0
        };
        let common_neighbors = left
            .neighbors
            .iter()
            .filter(|n| right.neighbors.contains(n))
            .count();
        let context = if lexical > 0.05 || tag > 0.0 {
            0.22 * common_neighbors.min(2) as f64
        } else {
            0.0
        };
        let mut raw = (lexical + tag + time + context) * corroboration + identity;
        if outside_span {
            raw *= 0.65;
        }
        let shared_timeline = !left.links.timelines.is_disjoint(&right.links.timelines);
        let competing = !left.links.disputes.is_disjoint(&right.links.disputes);
        let quoted_term = |source: &Profile, target: &Profile| {
            source
                .links
                .testimony
                .iter()
                .find(|term| {
                    !source.terms.contains_key(*term)
                        && target
                            .terms
                            .get(*term)
                            .is_some_and(|flags| flags & (NAME | BODY) != 0)
                        && self.weights.get(*term).is_some_and(|weight| *weight >= 0.5)
                })
                .cloned()
        };
        let quote = [quoted_term(left, right), quoted_term(right, left)]
            .into_iter()
            .flatten()
            .min();
        let linked_reference = !left.links.disputes.is_disjoint(&right.links.references)
            || !right.links.disputes.is_disjoint(&left.links.references);
        let has_testimony = !left.links.testimony.is_empty() || !right.links.testimony.is_empty();
        let title_collision = !shared_identifier
            && ((left.repeated_title && left.links.testimony.is_empty())
                || (right.repeated_title && right.links.testimony.is_empty()))
            && !body_code
            && independent_body_terms < 2
            && !(specific_body
                && (tag > 0.0
                    || (shared_timeline && (words[0].0 >= 0.5 || independent_body_terms > 0))));
        // A narrow, explicitly curated collection can warn about distant
        // matches to an undated member. Never assign a date to that record.
        let separated = |a: &Profile, b: &Profile| {
            let Some(start) = b.year else { return false };
            let end = b.end.unwrap_or(start);
            if let Some(year) = a.year {
                year > end.saturating_add(40) || start > a.end.unwrap_or(year).saturating_add(40)
            } else {
                !a.links.periods.is_empty()
                    && a.links.periods.iter().all(|&(lo, hi)| {
                        lo > end.saturating_add(40) || start > hi.saturating_add(40)
                    })
            }
        };
        let distant = left.discovery
            && !shared_identifier
            && independent_body_terms < 2
            && (separated(left, right) || separated(right, left));
        let catalogue_only =
            left.discovery && shared_citation && !shared_name && !shared_identifier;
        // These are review priorities, not probabilities or claim confidence.
        // Avoid compounding lexical bonuses in ambiguous cases. A graph
        // connection to a documented dispute can still warrant comparison.
        if title_collision || distant || catalogue_only {
            raw = raw.min(0.30);
        } else {
            if shared_timeline && description_match && !ambiguous_name {
                raw += 0.12;
            }
            if shared_timeline
                && tag > 0.0
                && (lexical > 0.0 || compatible_years)
                && !ambiguous_name
            {
                raw += 0.30;
            }
            if tag > 0.0 && (compatible_years || phrase.0 > 0.0) && !ambiguous_name && has_testimony
            {
                raw += 0.30;
            }
            if left.discovery && shared_name && shared_citation && phrase.0 > 0.0 && tag > 0.0 {
                raw += 0.32;
            }
            if description_match && compatible_years && has_testimony {
                raw += 0.09;
            }
            if !compatible_years
                && description_match
                && tag > 0.0
                && !ambiguous_name
                && (left.year.is_none() || right.year.is_none())
                && has_testimony
            {
                raw += 0.16;
            }
            if quote.is_some() {
                raw += 0.34;
            }
        }
        // A single calendar word, ordinal or small count is weak on its own.
        // Keep eligibility unchanged, preserving phrases, identifiers and independent support.
        let incidental = left.discovery
            && words[1].0 == 0.0
            && phrase.0 == 0.0
            && tag == 0.0
            && context == 0.0
            && !shared_identifier
            && quote.is_none()
            && matches!(
                words[0].1,
                "january"
                    | "february"
                    | "march"
                    | "april"
                    | "may"
                    | "june"
                    | "july"
                    | "august"
                    | "september"
                    | "october"
                    | "november"
                    | "december"
                    | "first"
                    | "second"
                    | "third"
                    | "fourth"
                    | "fifth"
                    | "three"
                    | "four"
                    | "five"
                    | "six"
                    | "seven"
                    | "eight"
                    | "nine"
                    | "ten"
            );
        // A shared dispute in two directly curated collections is a
        // retrieval cue, never a new edge or a statement about reliability.
        let same_topic = !left.links.topics.is_disjoint(&right.links.topics);
        let direct = left
            .links
            .topics
            .intersection(&right.links.topics)
            .any(|i| {
                [left, right].iter().any(|p| {
                    p.links.disputes.contains(i)
                        || p.links.references.contains(i)
                        || p.links.anchors.contains(i)
                })
            });
        let quote_in_body = quote.as_ref().is_some_and(|term| {
            [left, right].iter().any(|p| {
                p.terms
                    .get(term)
                    .is_some_and(|f| f & BODY != 0 && f & NAME == 0)
            })
        });
        let reviewable =
            left.discovery && !ambiguous && !distant && !outside_span && !shared_identifier;
        let corroborated = reviewable
            && same_topic
            && ((independent_body_terms > 0 && !incidental)
                || (description_match && (direct || shared_timeline) && !incidental)
                || (tag > 0.0 && (shared_timeline || direct && compatible_years))
                || quote_in_body
                || (shared_timeline && compatible_years && direct));
        if corroborated {
            raw = raw.max(if specific_body && tag > 0.0 {
                0.45
            } else if tag > 0.0 || quote_in_body || independent_body_terms > 0 {
                0.39
            } else {
                0.37
            });
        }
        // Require a second cue for weak comparisons across separate
        // series. Neither a number nor a short stem can link records alone.
        let parallel_series = reviewable
            && same_topic
            && !shared_timeline
            && (compatible_years || left.year.is_none() || right.year.is_none());
        let short_match = |a: &Profile, b: &Profile| {
            a.short_forms.iter().any(|term| {
                b.terms
                    .get(term)
                    .is_some_and(|f| f & BODY != 0 && f & NAME == 0)
                    && self.weights.get(term).is_some_and(|w| *w >= 0.5)
            })
        };
        let plural =
            parallel_series && direct && (short_match(left, right) || short_match(right, left));
        let number =
            parallel_series && compatible_years && !left.numbers.is_disjoint(&right.numbers);
        if plural || number {
            raw = raw.max(if number { 0.64 } else { 0.50 });
        }
        if reviewable && quote_in_body && !title_collision {
            raw = raw.max(0.38);
        }
        // A title quoted verbatim in a description may just be a namesake.
        // Avoid counting it as several independent words plus a phrase.
        let title_echo = |p: &Profile, other: &Profile| {
            p.names.iter().any(|name| {
                name.contains(' ') && other.terms.get(name).is_some_and(|flags| flags & BODY != 0)
            })
        };
        let numbered_phrase = phrase.1.chars().any(|c| c.is_ascii_digit());
        let echo = left.discovery
            && !numbered_phrase
            && !shared_identifier
            && !same_topic
            && !shared_timeline
            && !body_code
            && independent_body_terms < 2
            && (title_echo(left, right) || title_echo(right, left));
        let unsupported_name = left.discovery
            && !numbered_phrase
            && !(specific_body && tag > 0.0)
            && !shared_identifier
            && !same_topic
            && !shared_timeline
            && (left.repeated_title || right.repeated_title)
            && !body_code
            && independent_body_terms < 2
            && !quote_in_body;
        if echo
            || unsupported_name
            || (left.discovery
                && shared_name
                && !shared_identifier
                && !shared_citation
                && !same_topic
                && independent_body_terms < 2)
        {
            raw = raw.min(0.30);
        }
        if incidental {
            raw = raw.min(0.40);
        }
        // A separate use of the same title or alias in another collection
        // should not receive credit for the participant's context.
        let competing_title = left.discovery
            && (left.competing_title || right.competing_title)
            && !shared_identifier
            && !same_topic
            && !numbered_phrase
            && !body_code
            && !shared_citation
            && (independent_body_terms < 2 || shared_name);
        if competing_title {
            raw = raw.min(0.30);
        }
        let series_match = reviewable
            && shared_timeline
            && !incidental
            && !competing_title
            && ((description_match && same_topic && (direct || !title_collision))
                || (tag >= 0.12
                    && !echo
                    && (same_topic
                        || compatible_years
                        || (left.year.is_some() != right.year.is_some()))));
        if series_match {
            raw = raw.max(0.52);
        }
        let rare_tag = reviewable
            && tag >= 0.15
            && !shared_timeline
            && (compatible_years || left.year.is_none() || right.year.is_none())
            && !competing_title
            && (has_testimony || !left.links.topics.is_empty() || !right.links.topics.is_empty());
        if rare_tag {
            raw = raw.max(0.38);
        }
        // Restrict a lone cross-field token without other context.
        let lone_token = reviewable
            && !same_topic
            && !shared_timeline
            && !has_testimony
            && !linked_reference
            && tag == 0.0
            && phrase.0 == 0.0
            && words[1].0 == 0.0
            && independent_body_terms == 0
            && !body_code
            && context == 0.0;
        if lone_token {
            raw = raw.min(0.30);
        }
        let quantity = reviewable
            && !competing_title
            && (same_topic || has_testimony || shared_timeline)
            && !left.quantities.is_disjoint(&right.quantities);
        if quantity {
            raw = raw.max(0.62);
        }
        // A tag echoed in the text plus a count or ordinal is not two
        // independent signals for a connection across collections.
        let tag_echo = reviewable
            && !same_topic
            && !shared_timeline
            && !body_code
            && !numbered_phrase
            && shared_tag.is_some_and(|tag| {
                words.iter().any(|(w, term)| *w > 0.0 && *term == tag)
                    && words.iter().all(|(w, term)| {
                        *w == 0.0
                            || *term == tag
                            || count_word(term).is_some()
                            || matches!(*term, "first" | "second" | "third" | "fourth" | "fifth")
                    })
            });
        if tag_echo && !quantity {
            raw = raw.min(0.30);
        }
        let clock = reviewable
            && !competing_title
            && shared_timeline
            && compatible_years
            && (left.clocks.near_written(&right.clocks) || right.clocks.near_written(&left.clocks));
        if clock {
            raw = raw.max(0.61);
        }
        let focused = !left
            .links
            .paired_disputes
            .is_disjoint(&right.links.paired_disputes);
        // The reference connects distinct collections to one disputed subject.
        if linked_reference {
            raw = raw.max(if same_topic && !shared_timeline {
                0.48
            } else {
                0.46
            });
        }
        if competing {
            // A two-account dispute has a single comparison to review.
            // Larger groups keep the existing floor to avoid flooding the queue.
            raw = raw.max(if focused { 1.05 } else { 0.68 });
        }
        let score = if raw <= 0.75 {
            raw
        } else {
            0.75 + 0.25 * (1.0 - (-4.0 * (raw - 0.75)).exp())
        };
        let mut reasons = Vec::new();
        if clock {
            reasons
                .push("possible clock readings within 15 minutes; verify date and AM or PM".into());
        }
        if quantity {
            reasons.push("same count and following term in both descriptions".into());
        }
        if tag_echo && !quantity {
            reasons.push("tag repeated in wording without independent support".into());
        }
        if lone_token && words[0].0 > 0.0 {
            reasons.push("isolated term without supporting context".into());
        }
        if competing_title {
            reasons.push("a different record with this title belongs to a dispute timeline".into());
        }
        if series_match {
            reasons.push("corroborating context within a small curated timeline".into());
        }
        if rare_tag {
            reasons.push("uncommon shared tag; verify the subject".into());
        }
        if plural {
            reasons.push(
                "possible singular and plural match across timelines linked to the dispute".into(),
            );
        }
        if number {
            reasons.push("matching number in descriptions across timelines linked to the dispute; check units".into());
        }
        if unsupported_name && !title_collision {
            reasons.push("reused title without independent context".into());
        }
        if corroborated {
            reasons.push("small timelines linked to a common dispute; compare the records".into());
        }
        if echo {
            reasons.push("title repeated in a description; check for namesakes".into());
        }
        if template && phrase.0 > 0.0 {
            reasons.push("recurring phrase discounted without distinctive terms".into());
        }
        if incidental {
            reasons.push("isolated calendar or counting term discounted".into());
        }
        if focused {
            reasons.push("two accounts in a shared evidence-backed dispute".into());
        }
        if competing {
            reasons.push("compare disputed accounts with evidence about a common record".into());
        }
        if linked_reference {
            reasons.push("reference to the subject of a documented dispute".into());
        }
        if distant {
            reasons.push("distant dates or timeline context; check the period".into());
        }
        if let Some(term) = quote {
            reasons.push(format!(
                "term '{term}' occurs in a linked evidence quotation and the other record"
            ));
        }
        if has_testimony
            && !title_collision
            && !distant
            && !catalogue_only
            && (description_match || tag > 0.0)
        {
            reasons.push("linked claim includes quoted evidence; verify its relevance".into());
        }
        if shared_timeline {
            reasons.push("direct members of the same small timeline".into());
        }
        if title_collision {
            reasons.push("title reused elsewhere; wording may refer to another record".into());
        }
        if phrase.0 > 0.0 {
            reasons.push(format!("Shared phrase or identifier “{}”", phrase.1));
        }
        let matches: Vec<_> = words
            .iter()
            .filter(|x| x.0 > 0.0)
            .take(3)
            .map(|x| x.1)
            .collect();
        if !matches.is_empty() {
            reasons.push(format!("matching terms “{}”", matches.join("”, “")));
        }
        if let Some(t) = shared_tag.filter(|_| tag > 0.0) {
            reasons.push(format!("shared tag “{t}”"));
        }
        if context > 0.0 {
            reasons.push(format!("distinctive description terms also link both entries to {common_neighbors} other records"));
        }
        if identity > 0.0 {
            reasons.push("matching explicit external identifier".into());
        }
        if compatible_years {
            reasons.push("documented date ranges overlap or lie within five years".into());
        }
        if ambiguous {
            reasons.push(
                if shared_citation {
                    "matching catalogue citation discounted; compare the underlying records"
                } else if left.title == right.title {
                    "repeated title discounted pending independent corroboration"
                } else {
                    "shared name discounted pending independent corroboration"
                }
                .into(),
            );
        }
        if outside_span {
            reasons.push("earlier record predates the documented personal interval".into());
        }
        (score, reasons.join(", "))
    }
}
