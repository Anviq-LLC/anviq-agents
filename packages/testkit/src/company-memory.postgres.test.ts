// Copyright 2026 Anviq LLC. All rights reserved.
import { companyMemoryForSpace } from "@anviq/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Person } from "./team-harness.js";
import { createTeamHarness } from "./team-harness.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeWithDatabase = hasDb ? describe : describe.skip;

type Memory = { content: string; revision: number; canEdit: boolean };

/**
 * Company memory is what every bot in a team knows. Owners and admins write it, members read it,
 * and it belongs to the team: no person's own memory listing or export ever returns it.
 */
describeWithDatabase("company memory and the team log", () => {
  let harness: Awaited<ReturnType<typeof createTeamHarness>>["harness"];
  let cy: Person;
  let ana: Person;
  let ben: Person;
  let organizationId: string;
  let teamSpaceId: string;
  const rule = () => `Company rule ${harness.stamp}: refunds above 500 need a manager.`;

  beforeAll(async () => {
    const created = await createTeamHarness("company-memory", ["cy", "ana", "ben"]);
    harness = created.harness;
    [cy, ana, ben] = created.people as [Person, Person, Person];
    teamSpaceId = harness.teamSpaceId;
    const { organizations } = await harness.ok<{
      organizations: Array<{ id: string; spaceIds: string[] }>;
    }>(cy, "organizations/list");
    organizationId = organizations.find((team) => team.spaceIds.includes(teamSpaceId))
      ?.id as string;
  }, 120_000);

  afterAll(async () => {
    await harness?.stop();
  });

  it("starts empty, and only an owner or admin can change it", async () => {
    const empty = await harness.ok<Memory>(ana, "organizations/memory/get", { organizationId });
    expect(empty).toMatchObject({ content: "", revision: 0, canEdit: false });
    await harness.denied(ana, "organizations/memory/set", { organizationId, content: "mine" });
    const saved = await harness.ok<{ revision: number }>(cy, "organizations/memory/set", {
      organizationId,
      content: rule(),
    });
    expect(saved.revision).toBe(1);
    const seen = await harness.ok<Memory>(ana, "organizations/memory/get", { organizationId });
    expect(seen).toMatchObject({ content: rule(), revision: 1, canEdit: false });
    expect(
      (await harness.ok<Memory>(cy, "organizations/memory/get", { organizationId })).canEdit,
    ).toBe(true);
  });

  it("refuses a stale edit and keeps the history", async () => {
    await harness.denied(cy, "organizations/memory/set", {
      organizationId,
      content: "overwrite",
      expectedRevision: 0,
    });
    const next = await harness.ok<{ revision: number }>(cy, "organizations/memory/set", {
      organizationId,
      content: `${rule()} Updated.`,
      expectedRevision: 1,
    });
    expect(next.revision).toBe(2);
    const revisions = await harness.db.memoryRevision.count({
      where: { document: { userId: `org:${organizationId}` } },
    });
    expect(revisions).toBe(2);
  });

  it("never shows up in a person's own memory", async () => {
    for (const person of [cy, ana, ben]) {
      const listed = await harness.ok(person, "memory/list", {});
      expect(JSON.stringify(listed)).not.toContain(rule());
      const exported = await harness.ok(person, "memory/exportMarkdown", {});
      expect(JSON.stringify(exported)).not.toContain(rule());
      const found = await harness.ok(person, "search/query", { q: "refunds" });
      expect(JSON.stringify(found)).not.toContain("Company rule");
    }
  });

  it("reaches the team's runs and no one else's", async () => {
    expect(await companyMemoryForSpace(harness.db, teamSpaceId)).toContain("Updated.");
    const personal = await harness.db.space.findFirst({
      where: { id: { not: teamSpaceId }, memberships: { some: { userId: ana.userId } } },
      select: { id: true },
    });
    expect(personal).not.toBeNull();
    expect(await companyMemoryForSpace(harness.db, personal?.id as string)).toBeUndefined();
  });

  it("lets a member suggest a note that only an admin can approve into company memory", async () => {
    const note = `Greet customers by first name ${harness.stamp}.`;
    const proposed = await harness.ok<{ id: string }>(ana, "organizations/memory/propose", {
      organizationId,
      content: note,
    });
    type Proposal = { id: string; content: string; proposedBy: string; mine: boolean };
    const mine = await harness.ok<Proposal[]>(ana, "organizations/memory/proposals", {
      organizationId,
    });
    expect(mine.map((proposal) => proposal.content)).toEqual([note]);
    expect(mine[0]?.mine).toBe(true);
    expect(
      await harness.ok<Proposal[]>(ben, "organizations/memory/proposals", { organizationId }),
    ).toEqual([]);
    const waiting = await harness.ok<Proposal[]>(cy, "organizations/memory/proposals", {
      organizationId,
    });
    expect(waiting.map((proposal) => [proposal.proposedBy, proposal.content])).toEqual([
      ["ana", note],
    ]);

    await harness.denied(ana, "organizations/memory/decide", {
      proposalId: proposed.id,
      approve: true,
    });
    const before = await harness.ok<Memory>(cy, "organizations/memory/get", { organizationId });
    expect(before.content).not.toContain(note);
    await harness.ok(cy, "organizations/memory/decide", {
      proposalId: proposed.id,
      approve: true,
    });
    const after = await harness.ok<Memory>(cy, "organizations/memory/get", { organizationId });
    expect(after.content).toContain(note);
    expect(after.content).toContain(rule());
    expect(after.revision).toBe(before.revision + 1);
    await harness.denied(cy, "organizations/memory/decide", {
      proposalId: proposed.id,
      approve: false,
    });
    expect(
      await harness.ok<Proposal[]>(cy, "organizations/memory/proposals", { organizationId }),
    ).toEqual([]);
    const leftover = await harness.db.memoryDocument.count({
      where: { userId: `org:${organizationId}`, scope: "org_proposal" },
    });
    expect(leftover).toBe(0);
  });

  it("discards a rejected suggestion without touching company memory", async () => {
    const proposed = await harness.ok<{ id: string }>(ben, "organizations/memory/propose", {
      organizationId,
      content: "Never mention pricing.",
    });
    const before = await harness.ok<Memory>(cy, "organizations/memory/get", { organizationId });
    await harness.ok(cy, "organizations/memory/decide", {
      proposalId: proposed.id,
      approve: false,
    });
    const after = await harness.ok<Memory>(cy, "organizations/memory/get", { organizationId });
    expect(after).toMatchObject({ content: before.content, revision: before.revision });
    await harness.denied(ben, "organizations/memory/propose", { organizationId, content: "   " });
  });

  it("keeps an audit trail of memory changes that members cannot read in full", async () => {
    const read = async (person: Person) =>
      (
        await harness.ok<{ events: Array<{ action: string; actorLabel: string | null }> }>(
          person,
          "audit/events",
          {},
        )
      ).events;
    const actions = (await read(cy)).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "organization.memory_updated",
        "organization.memory_approved",
        "organization.memory_rejected",
      ]),
    );
    expect((await read(ana)).map((event) => event.action)).not.toContain(
      "organization.memory_updated",
    );
  });
});
