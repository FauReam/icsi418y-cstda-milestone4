import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { ObjectId } from "mongodb";
import { connectDatabase } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";

let client, db, app, student, generalTab;
const password = "US05-event-test-password-42";

before(async () => {
  ({ client, db } = await connectDatabase(
    process.env.MONGO_TEST_URI || "mongodb://127.0.0.1:27018",
    `cstda_test_${randomUUID().replaceAll("-", "")}`,
  ));
  const password_hash = await hashPassword(password);
  const userId = new ObjectId();
  generalTab = new ObjectId();
  await db.collection("users").insertOne({
    _id: userId,
    username: "us05_tester",
    password_hash,
  });
  await db.collection("tabs").insertOne({
    _id: generalTab,
    user_id: userId,
    name: "General",
    name_key: "general",
    default_color: "#245a48",
  });
  app = await createApp(db);
  student = request.agent(app);
  await student
    .post("/api/auth/login")
    .send({ username: "us05_tester", password })
    .expect(200);
});

after(async () => {
  if (db) await db.dropDatabase();
  if (client) await client.close();
});

test("US-05: create event trims title and persists optional end_time", async () => {
  const res = await student
    .post("/api/events")
    .send({
      title: "  Project Sync  ",
      date: "2026-12-09",
      start_time: "09:30",
      end_time: "10:15",
      tab_id: String(generalTab),
    })
    .expect(201);

  assert.equal(res.body.event.title, "Project Sync");
  assert.equal(res.body.event.date, "2026-12-09");
  assert.equal(res.body.event.start_time, "09:30");
  assert.equal(res.body.event.end_time, "10:15");

  const listed = await student
    .get("/api/events?from=2026-12-09&to=2026-12-09")
    .expect(200);
  assert.equal(listed.body.events.length, 1);
  assert.equal(listed.body.events[0]._id, res.body.event._id);
});

test("US-05: reject missing/blank/overlong titles, invalid dates, and invalid times", async () => {
  const base = {
    title: "Valid Event",
    date: "2026-12-09",
    start_time: "14:00",
    tab_id: String(generalTab),
  };

  const invalidPayloads = [
    { ...base, title: "" },
    { ...base, title: "     " },
    { ...base, title: "a".repeat(121) },
    { ...base, date: "2026-02-30" },
    { ...base, date: "1899-12-31" },
    { ...base, start_time: "" },
    { ...base, start_time: "25:00" },
    { ...base, end_time: "14:00" },
    { ...base, end_time: "13:30" },
  ];

  for (const payload of invalidPayloads) {
    const res = await student.post("/api/events").send(payload).expect(400);
    assert.ok(res.body.message, "Expected descriptive validation message");
  }
});
