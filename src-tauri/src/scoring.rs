use std::collections::{BTreeMap, BTreeSet, HashMap};

use crate::{
    importer::{identity_keys, metadata_identity_keys},
    model::EpochNode,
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

#[derive(Default)]
pub struct Profile {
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
        let score = if raw <= 0.75 {
            raw
        } else {
            0.75 + 0.25 * (1.0 - (-4.0 * (raw - 0.75)).exp())
        };
        let mut reasons = Vec::new();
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
