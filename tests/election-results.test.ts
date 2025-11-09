// tests/election-results.test.ts
import { describe, it, expect, beforeEach } from "vitest";

const ERR_NOT_AUTHORIZED = 300;
const ERR_ELECTION_NOT_FOUND = 301;
const ERR_ELECTION_NOT_CLOSED = 302;
const ERR_ALREADY_PUBLISHED = 303;
const ERR_QUORUM_NOT_MET = 304;
const ERR_INVALID_WINNER = 305;

interface Result {
  electionId: number;
  winnerIndex: number;
  winnerName: string;
  totalVotes: number;
  quorumMet: boolean;
  quorumPercent: number;
  requiredVotes: number;
  publishedAt: bigint;
  publishedBy: string;
  hashProof: string;
}

class MockElectionManager {
  elections = new Map<number, any>();
  getElection(id: number) {
    return this.elections.get(id) || null;
  }
}

class ElectionResultsMock {
  state = {
    owner: "ST1OWNER",
    results: new Map<number, Result>(),
    published: new Map<number, boolean>(),
  };
  blockHeight = 5000n;
  caller = "ST1OWNER";
  electionManager = new MockElectionManager();

  reset() {
    this.state = {
      owner: "ST1OWNER",
      results: new Map(),
      published: new Map(),
    };
    this.blockHeight = 5000n;
    this.caller = "ST1OWNER";
    this.electionManager.elections.clear();
  }

  publishResult(
    electionId: number,
    winnerIndex: number,
    winnerName: string,
    totalVotes: number,
    quorumPercent: number,
    requiredVotes: number,
    hashProof: Buffer
  ) {
    const election = this.electionManager.getElection(electionId);
    if (!election) return { ok: false, value: ERR_ELECTION_NOT_FOUND };
    if (this.caller !== this.state.owner)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.blockHeight <= election.endHeight)
      return { ok: false, value: ERR_ELECTION_NOT_CLOSED };
    if (this.state.published.get(electionId))
      return { ok: false, value: ERR_ALREADY_PUBLISHED };
    if (winnerIndex >= election.candidates.length)
      return { ok: false, value: ERR_INVALID_WINNER };

    const quorumMet = totalVotes >= requiredVotes;
    if (!quorumMet) return { ok: false, value: ERR_QUORUM_NOT_MET };

    this.state.results.set(electionId, {
      electionId,
      winnerIndex,
      winnerName,
      totalVotes,
      quorumMet: true,
      quorumPercent,
      requiredVotes,
      publishedAt: this.blockHeight,
      publishedBy: this.caller,
      hashProof: hashProof.toString("hex"),
    });
    this.state.published.set(electionId, true);
    return { ok: true, value: true };
  }

  forcePublish(
    electionId: number,
    winnerIndex: number,
    winnerName: string,
    totalVotes: number,
    hashProof: Buffer
  ) {
    const election = this.electionManager.getElection(electionId);
    if (!election) return { ok: false, value: ERR_ELECTION_NOT_FOUND };
    if (this.caller !== this.state.owner)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.blockHeight <= election.endHeight)
      return { ok: false, value: ERR_ELECTION_NOT_CLOSED };

    this.state.results.set(electionId, {
      electionId,
      winnerIndex,
      winnerName,
      totalVotes,
      quorumMet: false,
      quorumPercent: 0,
      requiredVotes: 0,
      publishedAt: this.blockHeight,
      publishedBy: this.caller,
      hashProof: hashProof.toString("hex"),
    });
    this.state.published.set(electionId, true);
    return { ok: true, value: true };
  }

  getResult(electionId: number): Result | null {
    return this.state.results.get(electionId) ?? null;
  }

  isPublished(electionId: number): boolean {
    return this.state.published.get(electionId) ?? false;
  }
}

describe("ElectionResults", () => {
  let results: ElectionResultsMock;

  beforeEach(() => {
    results = new ElectionResultsMock();
    results.reset();
  });

  it("publishes valid result when quorum met", () => {
    results.electionManager.elections.set(0, {
      endHeight: 4000n,
      candidates: ["Alice", "Bob", "Charlie"],
    });
    results.blockHeight = 5000n;

    const proof = Buffer.from("a".repeat(64), "hex");
    const res = results.publishResult(0, 1, "Bob", 750, 60, 700, proof);
    expect(res.ok).toBe(true);

    const result = results.getResult(0);
    expect(result?.winnerName).toBe("Bob");
    expect(result?.quorumMet).toBe(true);
    expect(result?.totalVotes).toBe(750);
  });

  it("rejects publication before election ends", () => {
    results.electionManager.elections.set(0, { endHeight: 6000n });
    results.blockHeight = 5000n;
    const res = results.publishResult(
      0,
      0,
      "Alice",
      100,
      50,
      90,
      Buffer.alloc(32)
    );
    expect(res.ok).toBe(false);
    expect(res.value).toBe(ERR_ELECTION_NOT_CLOSED);
  });

  it("rejects non-owner publication", () => {
    results.caller = "ST2HACKER";
    results.electionManager.elections.set(0, { endHeight: 1000n });
    results.blockHeight = 5000n;
    const res = results.publishResult(0, 0, "X", 100, 50, 90, Buffer.alloc(32));
    expect(res.ok).toBe(false);
    expect(res.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects double publication", () => {
    results.electionManager.elections.set(0, {
      endHeight: 1000n,
      candidates: ["A"],
    });
    results.blockHeight = 5000n;
    results.publishResult(0, 0, "A", 100, 50, 90, Buffer.alloc(32));
    const res = results.publishResult(0, 0, "A", 100, 50, 90, Buffer.alloc(32));
    expect(res.ok).toBe(false);
    expect(res.value).toBe(ERR_ALREADY_PUBLISHED);
  });

  it("rejects when quorum not met", () => {
    results.electionManager.elections.set(0, {
      endHeight: 1000n,
      candidates: ["A"],
    });
    results.blockHeight = 5000n;
    const res = results.publishResult(0, 0, "A", 80, 60, 100, Buffer.alloc(32));
    expect(res.ok).toBe(false);
    expect(res.value).toBe(ERR_QUORUM_NOT_MET);
  });

  it("allows force-publish even without quorum", () => {
    results.electionManager.elections.set(0, {
      endHeight: 1000n,
      candidates: ["A"],
    });
    results.blockHeight = 5000n;
    const res = results.forcePublish(0, 0, "A", 10, Buffer.alloc(32));
    expect(res.ok).toBe(true);
    const result = results.getResult(0);
    expect(result?.quorumMet).toBe(false);
    expect(result?.winnerName).toBe("A");
  });

  it("validates winner index bounds", () => {
    results.electionManager.elections.set(0, {
      endHeight: 1000n,
      candidates: ["A", "B"],
    });
    results.blockHeight = 5000n;
    const res = results.publishResult(0, 5, "X", 100, 50, 90, Buffer.alloc(32));
    expect(res.ok).toBe(false);
    expect(res.value).toBe(ERR_INVALID_WINNER);
  });

  it("stores hash proof correctly", () => {
    results.electionManager.elections.set(0, {
      endHeight: 1000n,
      candidates: ["A"],
    });
    results.blockHeight = 5000n;
    const proof = Buffer.from("deadbeefdeadbeefdeadbeefdeadbeef", "hex");
    results.publishResult(0, 0, "A", 100, 50, 90, proof);
    const result = results.getResult(0);
    expect(result?.hashProof).toBe("deadbeefdeadbeefdeadbeefdeadbeef");
  });

  it("returns null for unpublished elections", () => {
    expect(results.getResult(999)).toBe(null);
  });

  it("isPublished works correctly", () => {
    results.electionManager.elections.set(0, {
      endHeight: 1000n,
      candidates: ["A"],
    });
    results.blockHeight = 5000n;
    expect(results.isPublished(0)).toBe(false);
    results.publishResult(0, 0, "A", 100, 50, 90, Buffer.alloc(32));
    expect(results.isPublished(0)).toBe(true);
  });
});
