use time::{OffsetDateTime, UtcOffset};

pub fn now() -> String {
    format_utc(OffsetDateTime::now_utc())
}

// EPOCH historically stores UTC with an explicit offset and groups fractional
// seconds into 3, 6 or 9 digits. Existing SQLite and portable strings stay intact.
fn format_utc(value: OffsetDateTime) -> String {
    let utc = value.to_offset(UtcOffset::UTC);
    let nanos = utc.nanosecond();
    let fraction = if nanos == 0 {
        String::new()
    } else if nanos.is_multiple_of(1_000_000) {
        format!(".{:03}", nanos / 1_000_000)
    } else if nanos.is_multiple_of(1_000) {
        format!(".{:06}", nanos / 1_000)
    } else {
        format!(".{nanos:09}")
    };
    format!(
        "{}T{:02}:{:02}:{:02}{fraction}+00:00",
        utc.date(),
        utc.hour(),
        utc.minute(),
        utc.second()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::format_description::well_known::Rfc3339;

    #[test]
    fn preserves_utc_wire_spelling_and_offset_instants() {
        for (input, expected) in [
            ("2024-03-10T01:59:59-05:00", "2024-03-10T06:59:59+00:00"),
            ("2024-03-10T03:00:00-04:00", "2024-03-10T07:00:00+00:00"),
            (
                "2024-11-03T01:30:00.1-04:00",
                "2024-11-03T05:30:00.100+00:00",
            ),
            (
                "2024-11-03T01:30:00.00123-05:00",
                "2024-11-03T06:30:00.001230+00:00",
            ),
            (
                "2000-02-29T23:59:59.000000001Z",
                "2000-02-29T23:59:59.000000001+00:00",
            ),
        ] {
            let instant = OffsetDateTime::parse(input, &Rfc3339).unwrap();
            assert_eq!(format_utc(instant), expected);
            assert_eq!(OffsetDateTime::parse(expected, &Rfc3339).unwrap(), instant);
        }
    }

    #[test]
    fn portable_day_precision_and_ordering_are_preserved() {
        use crate::validation::dates;
        for day in ["0000-02-29", "2000-02-29", "9999-12-31"] {
            assert!(dates(Some(day), Some(day)).is_ok());
        }
        for day in [
            "1900-02-29",
            "2024-13-01",
            "2024-2-29",
            "2024-02-29Z",
            "２０２４-02-29",
        ] {
            assert!(dates(Some(day), None).is_err());
        }
        assert!(dates(Some("2024-02-29"), Some("2024-02-28")).is_err());
        assert!(dates(None, None).is_ok());
    }
}
