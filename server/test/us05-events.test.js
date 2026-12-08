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

test("US-05: edit event preserves ID and invalid updates leave saved event unchanged", async () => {
  const created = await student
    .post("/api/events")
    .send({
      title: "Draft Review",
      date: "2026-12-10",
      start_time: "11:00",
      tab_id: String(generalTab),
    })
    .expect(201);
  const id = created.body.event._id;

  const updated = await student
    .put(`/api/events/${id}`)
    .send({
      title: "Final Review",
      date: "2026-12-10",
      start_time: "11:30",
      end_time: "12:30",
      tab_id: String(generalTab),
    })
    .expect(200);

  assert.equal(updated.body.event._id, id);
  assert.equal(updated.body.event.title, "Final Review");
  assert.equal(updated.body.event.end_time, "12:30");

  await student
    .put(`/api/events/${id}`)
    .send({
      title: "Final Review",
      date: "2026-12-10",
      start_time: "11:30",
      end_time: "10:00",
      tab_id: String(generalTab),
    })
    .expect(400);

  const afterInvalid = await student
    .get("/api/events?from=2026-12-10&to=2026-12-10")
    .expect(200);
  assert.equal(afterInvalid.body.events.length, 1);
  assert.equal(afterInvalid.body.events[0].title, "Final Review");
  assert.equal(afterInvalid.body.events[0].end_time, "12:30");
});

test("US-05: deleting an event removes only that event and returns 404 on repeat delete", async () => {
  const keep = await student
    .post("/api/events")
    .send({
      title: "Keep Me",
      date: "2026-12-11",
      start_time: "08:00",
      tab_id: String(generalTab),
    })
    .expect(201);
  const remove = await student
    .post("/api/events")
    .send({
      title: "Disposable Event",
      date: "2026-12-11",
      start_time: "09:00",
      tab_id: String(generalTab),
    })
    .expect(201);

  await student.delete(`/api/events/${remove.body.event._id}`).expect(204);
  await student.delete(`/api/events/${remove.body.event._id}`).expect(404);

  const remaining = await student
    .get("/api/events?from=2026-12-11&to=2026-12-11")
    .expect(200);
  assert.equal(remaining.body.events.length, 1);
  assert.equal(remaining.body.events[0]._id, keep.body.event._id);
  assert.equal(remaining.body.events[0].title, "Keep Me");
});
