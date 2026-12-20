"""Tests for automatic keyword tagging (app.converters.tags)."""

from app.converters.tags import extract_tags


def test_tags_are_lowercased_frequent_significant_words():
    text = "Python developer, Python developer, React developer and TypeScript developer."
    tags = extract_tags(text)
    assert tags[0] == "developer"
    assert "python" in tags
    assert "react" in tags


def test_tags_filter_stopwords_and_scaffolding():
    text = "Experience summary with years of experience and the and the Objective summary"
    assert extract_tags(text) == []


def test_tags_are_deterministic():
    text = "alpha beta gamma alpha beta delta"
    assert extract_tags(text) == ["alpha", "beta", "delta", "gamma"]


def test_tags_respect_top_n_and_ignore_short_tokens():
    text = "go java go java rust rust css css php php"
    assert len(extract_tags(text, top_n=2)) == 2
    # "go" / "css" / "php" are < 3 letters? No — filter is >= 3; check min length
    assert all(len(t) >= 3 for t in extract_tags(text))


def test_tags_never_include_digits_or_punctuation():
    text = "2021 2022 (555) 123-4567 Python 3.12"
    tags = extract_tags(text)
    assert tags == ["python"]


def test_tags_empty_input():
    assert extract_tags("") == []
    assert extract_tags("   \n  ") == []
    assert extract_tags(None) == []


def test_tags_accept_cyrillic():
    text = "разработчик разработчик разработчик инженер"
    tags = extract_tags(text)
    assert tags[0] == "разработчик"


def test_tags_ignore_urls_and_email_addresses():
    text = (
        "Builder builder builder of small useful tools.\n"
        "Portfolio: My Portfolio (https://portfolio-person.example.com/work)\n"
        "Email: Send me a message (sender@mail-host.example.com)\n"
        "Skills: Rust Rust Python\n"
    )
    tags = extract_tags(text)
    assert "https" not in tags
    assert "com" not in tags and "example" not in tags
    assert "portfolio-person" not in tags and "work" not in tags
    assert "mail-host" not in tags
    # Host/path words that appear ONLY inside URLs/emails are not tags.
    assert "person" not in tags and "host" not in tags
    assert tags[0] == "builder"
    assert "rust" in tags and "python" in tags
