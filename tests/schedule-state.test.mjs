import test from 'node:test';
import assert from 'node:assert/strict';
import {schedulePhase,groupScheduleEvents,reminderTags} from '../web/assets/schedules.js';

const now=Date.parse('2026-12-23T10:00:00.000Z');
const iso=(hour,minute=0)=>new Date(Date.UTC(2026,11,23,hour,minute)).toISOString();

test('日程按开始与结束时间显示即将到来、进行中和已结束',()=>{
  assert.equal(schedulePhase({startsAt:iso(11),endsAt:iso(12)},now),'upcoming');
  assert.equal(schedulePhase({startsAt:iso(10),endsAt:iso(11)},now),'ongoing');
  assert.equal(schedulePhase({startsAt:iso(9),endsAt:iso(11)},now),'ongoing');
  assert.equal(schedulePhase({startsAt:iso(9),endsAt:iso(10)},now),'ended');
  assert.equal(schedulePhase({startsAt:iso(8),endsAt:iso(9)},now),'ended');
});

test('没有结束时间的日程按点状日程处理',()=>{
  assert.equal(schedulePhase({startsAt:iso(11),endsAt:null},now),'upcoming');
  assert.equal(schedulePhase({startsAt:iso(10),endsAt:null},now),'ended');
  assert.equal(schedulePhase({startsAt:iso(9),endsAt:null},now),'ended');
});

test('没有勾选提醒时间的日程显示“不提醒”而不是报错',()=>{
  assert.deepEqual(reminderTags([]),['不提醒']);
  assert.deepEqual(reminderTags(null),['不提醒']);
  assert.deepEqual(reminderTags([0,60]),['开始时','提前 1 小时']);
});

test('日程按状态分组，并保持各组的时间顺序',()=>{
  const groups=groupScheduleEvents([
    {id:'ended-old',startsAt:iso(7),endsAt:iso(8)},
    {id:'ongoing-late',startsAt:iso(9,30),endsAt:iso(11)},
    {id:'ongoing-early',startsAt:iso(9),endsAt:iso(10,30)},
    {id:'upcoming-later',startsAt:iso(12),endsAt:iso(13)},
    {id:'upcoming-sooner',startsAt:iso(11),endsAt:iso(12)},
    {id:'point-ended',startsAt:iso(9),endsAt:null}
  ],now);
  assert.deepEqual(groups.ongoing.map(event=>event.id),['ongoing-early','ongoing-late']);
  assert.deepEqual(groups.upcoming.map(event=>event.id),['upcoming-sooner','upcoming-later']);
  assert.deepEqual(groups.ended.map(event=>event.id),['point-ended','ended-old']);
});
