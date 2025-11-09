// tests/election-manager.test.ts
import { describe, it, expect, beforeEach } from "vitest";

const ERR_NOT_AUTHORIZED = 200;
const ERR_ELECTION_NOT_FOUND = 201;
const ERR_ELECTION_EXISTS = 202;
const ERR_INVALID_TIMINGS = 203;
const ERR_ELECTION_CLOSED = 204;
const ERR_ELECTION_NOT_STARTED = 205;
const ERR_ALREADY_VOTED = 207;
const ERR_INVALID_QUORUM = 209;

interface Election {
  title: string;
  description: string;
  startHeight: bigint;
  endHeight: bigint;
  candidates: string[];
  quorumPercent: number;
  creator: string;
  createdAt: bigint;
  status: number;
}

class ElectionManagerMock {
  state = {
    owner: "ST1OWNER",
    nextElectionId: 0,
    elections: new Map<number, Election>(),
    votes: new Map<string, number>(),
    voterRecord: new Map<string, boolean>(),
  };
  blockHeight = 1000n;
  caller = "ST1OWNER";

  reset() {
    this.state = {
      owner: "ST1OWNER",
      nextElectionId: 0,
      elections: new Map(),
      votes: new Map(),
      voterRecord: new Map(),
    };
    this.blockHeight = 1000n;
    this.caller = "ST1OWNER";
  }

  createElection(
    title: string,
    description: string,
    startHeight: number,
    endHeight: number,
    candidates: string[],
    quorumPercent: number
  ) {
    if (this.caller !== this.state.owner)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (endHeight <= startHeight)
      return { ok: false, value: ERR_INVALID_TIMINGS };
    if (startHeight < Number(this.blockHeight))
      return { ok: false, value: ERR_INVALID_TIMINGS };
    if (quorumPercent < 1 || quorumPercent > 100)
      return { ok: false, value: ERR_INVALID_QUORUM };
    if (candidates.length === 0) return { ok: false, value: 0 };

    const id = this.state.nextElectionId++;
    this.state.elections.set(id, {
      title,
      description,
      startHeight: BigInt(startHeight),
      endHeight: BigInt(endHeight),
      candidates,
      quorumPercent,
      creator: this.caller,
      createdAt: this.blockHeight,
      status: 1,
    });
    return { ok: true, value: id };
  }

  getElection(id: number): Election | null {
    return this.state.elections.get(id) ?? null;
  }

  castVote(electionId: number, didHash: string, candidateIndex: number) {
    const election = this.state.elections.get(electionId);
    if (!election) return { ok: false, value: ERR_ELECTION_NOT_FOUND };
    if (this.blockHeight < election.startHeight)
      return { ok: false, value: ERR_ELECTION_NOT_STARTED };
    if (this.blockHeight > election.endHeight)
      return { ok: false, value: ERR_ELECTION_CLOSED };
    const voteKey = `${electionId}-${didHash}`;
    if (this.state.voterRecord.get(voteKey))
      return { ok: false, value: ERR_ALREADY_VOTED };

    this.state.voterRecord.set(voteKey, true);
    const voteCountKey = `${electionId}-${candidateIndex}`;
    this.state.votes.set(
      voteCountKey,
      (this.state.votes.get(voteCountKey) ?? 0) + 1
    );
    return { ok: true, value: true };
  }

  getVoteCount(electionId: number, candidateIndex: number): number {
    return this.state.votes.get(`${electionId}-${candidateIndex}`) ?? 0;
  }

  hasVoted(electionId: number, didHash: string): boolean {
    return this.state.voterRecord.get(`${electionId}-${didHash}`) ?? false;
  }
}

describe("ElectionManager", () => {
  let manager: ElectionManagerMock;

  beforeEach(() => {
    manager = new ElectionManagerMock();
    manager.reset();
  });

  it("creates election successfully", () => {
    const result = manager.createElection(
      "President 2025",
      "National election",
      1100,
      2000,
      ["Alice", "Bob"],
      60
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const election = manager.getElection(0);
    expect(election?.title).toBe("President 2025");
    expect(election?.candidates).toEqual(["Alice", "Bob"]);
  });

  it("rejects non-owner creation", () => {
    manager.caller = "ST2HACKER";
    const result = manager.createElection(
      "Hack",
      "desc",
      1100,
      2000,
      ["X"],
      50
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects invalid timings", () => {
    const result = manager.createElection("Bad", "desc", 1000, 999, ["A"], 50);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TIMINGS);
  });

  it("rejects past start height", () => {
    const result = manager.createElection("Past", "desc", 900, 2000, ["A"], 50);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TIMINGS);
  });

  it("rejects invalid quorum", () => {
    const result = manager.createElection("BadQ", "desc", 1100, 2000, ["A"], 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_QUORUM);
  });

  it("allows voting during election period", () => {
    manager.createElection("VoteTest", "desc", 1000, 2000, ["A", "B"], 50);
    manager.blockHeight = 1500n;
    const result = manager.castVote(0, "deadbeef", 0);
    expect(result.ok).toBe(true);
    expect(manager.getVoteCount(0, 0)).toBe(1);
  });

  it("prevents voting before start", () => {
    manager.createElection("Early", "desc", 2000, 3000, ["A"], 50);
    manager.blockHeight = 1500n;
    const result = manager.castVote(0, "abc", 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ELECTION_NOT_STARTED);
  });

  it("prevents double voting", () => {
    manager.createElection("Double", "desc", 1000, 2000, ["A"], 50);
    manager.blockHeight = 1500n;
    manager.castVote(0, "voter1", 0);
    const result = manager.castVote(0, "voter1", 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_VOTED);
  });

  it("tracks multiple candidates correctly", () => {
    manager.createElection("Multi", "desc", 1000, 2000, ["A", "B", "C"], 50);
    manager.blockHeight = 1500n;
    manager.castVote(0, "v1", 0);
    manager.castVote(0, "v2", 1);
    manager.castVote(0, "v3", 2);
    expect(manager.getVoteCount(0, 0)).toBe(1);
    expect(manager.getVoteCount(0, 1)).toBe(1);
    expect(manager.getVoteCount(0, 2)).toBe(1);
  });

  it("increments election ID correctly", () => {
    manager.createElection("E1", "d", 1100, 1200, ["A"], 50);
    manager.createElection("E2", "d", 1300, 1400, ["B"], 50);
    expect(manager.state.nextElectionId).toBe(2);
  });

  it("returns null for non-existent election", () => {
    expect(manager.getElection(999)).toBe(null);
  });

  it("hasVoted returns correct boolean", () => {
    manager.createElection("Check", "d", 1000, 2000, ["A"], 50);
    manager.blockHeight = 1500n;
    manager.castVote(0, "voterx", 0);
    expect(manager.hasVoted(0, "voterx")).toBe(true);
    expect(manager.hasVoted(0, "votery")).toBe(false);
  });

  it("preserves election metadata", () => {
    manager.createElection("Meta", "Full desc", 2000, 3000, ["X", "Y"], 75);
    const election = manager.getElection(0);
    expect(election?.description).toBe("Full desc");
    expect(election?.quorumPercent).toBe(75);
    expect(election?.createdAt).toBe(1000n);
  });
});
