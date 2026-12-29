import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  matchesMovieIdentity,
  matchesSeriesIdentity,
  parsePositiveId,
  normalizeMediaTitle,
} from "./media-match.ts";

describe("media identity matching", () => {
  it("parses only positive integer identifiers", () => {
    assert.equal(parsePositiveId(123), 123);
    assert.equal(parsePositiveId(" 123 "), 123);
    assert.equal(parsePositiveId(0), null);
    assert.equal(parsePositiveId(-5), null);
    assert.equal(parsePositiveId("movie_123"), null);
    assert.equal(parsePositiveId(null), null);
  });

  it("normalizes titles for exact comparison", () => {
    assert.equal(normalizeMediaTitle("  Dune   Part Two "), "dune part two");
    assert.equal(normalizeMediaTitle(undefined), "");
  });

  it("matches movies by TMDB id when both sides have one", () => {
    assert.equal(matchesMovieIdentity({ tmdbId: 438631 }, { tmdbId: "438631" }), true);
    // Same title, different TMDB id (remake): never the same movie.
    assert.equal(
      matchesMovieIdentity(
        { tmdbId: 438631, title: "Dune", year: 2021 },
        { tmdbId: 841, title: "Dune", year: 1984 }
      ),
      false
    );
  });

  it("falls back to title + compatible year only when an id is missing", () => {
    assert.equal(
      matchesMovieIdentity({ tmdbId: 438631, title: "Dune", year: 2021 }, { title: "Dune", year: 2021 }),
      true
    );
    assert.equal(
      matchesMovieIdentity({ tmdbId: 438631, title: "Dune", year: 2021 }, { title: "Dune", year: 1984 }),
      false
    );
    assert.equal(
      matchesMovieIdentity({ title: "Dune", releaseYear: "2021" }, { title: "Dune", releaseDate: "2021-10-22" }),
      true
    );
    assert.equal(matchesMovieIdentity({ title: "Dune" }, { title: "Dune" }), true);
    assert.equal(matchesMovieIdentity({ title: "Dune" }, { title: "Dune Part Two" }), false);
  });

  it("matches series by TMDB id, then TVDB id, then title + year", () => {
    assert.equal(matchesSeriesIdentity({ tmdbId: 100 }, { tmdbId: 100, tvdbId: 999 }), true);
    assert.equal(
      matchesSeriesIdentity({ tmdbId: 100, title: "The Office" }, { tmdbId: 200, title: "The Office" }),
      false
    );
    // TMDB id on one side, TVDB on the other must not be cross-compared as if they were the same namespace.
    assert.equal(
      matchesSeriesIdentity({ tmdbId: 100, title: "Other Show" }, { tvdbId: 100, title: "Different" }),
      false
    );
    assert.equal(
      matchesSeriesIdentity({ tvdbId: 500 }, { tmdbId: 100, tvdbId: 500 }),
      true
    );
    assert.equal(
      matchesSeriesIdentity({ tmdbId: 100, title: "The Office", releaseYear: "2024" }, { tvdbId: 0, title: "The Office", year: 2001 }),
      false
    );
    assert.equal(
      matchesSeriesIdentity({ title: "The Office", alternateTitles: [{ title: "Office US" }] }, { title: "Office US", year: 2005 }),
      true
    );
  });
});
