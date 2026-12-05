"""Heating anticipation through the real engine and optional calculation service."""
from datetime import UTC, timedelta

import pytest
from homeassistant.core import SupportsResponse

from custom_components.weekly_planner.anticipation import temperature
from custom_components.weekly_planner.validation import ANTICIPATION, ANTICIPATION_CONFIG

from .helpers import CLIMATE, Recorder, go_to, local, program, setup, slot

HOME = 'input_boolean.home'
AT_HOME = {'condition': 'state', 'entity_id': HOME, 'state': 'on'}
HALL = 'climate.hall'


@pytest.mark.parametrize('minutes',[0,45,120])
async def test_fixed_lead_applies_requested_setting_early(hass,hass_storage,freezer,minutes):
    rec=Recorder(hass)
    p=program()
    p['anticipation']={'mode':'fixed','minutes':minutes}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,5))
    rec.calls.clear()
    await go_to(hass,freezer,local(26,8)-timedelta(minutes=minutes))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})
    assert bool(engine.anticipation.records)==bool(minutes)


async def test_disabled_slot_does_not_inherit_fixed_lead(hass,hass_storage,freezer):
    rec=Recorder(hass)
    s=slot('s','08:00','12:00')
    s['anticipation']={'mode':'disabled'}
    p=program(slots=[s]);p['anticipation']={'mode':'fixed','minutes':45}
    await setup(hass,hass_storage,freezer,[p],local(26,7))
    rec.calls.clear()
    await go_to(hass,freezer,local(26,7,15))
    assert rec.calls==[]


async def test_manual_change_survives_until_normal_start(hass,hass_storage,freezer):
    rec=Recorder(hass)
    p=program();p['anticipation']={'mode':'fixed','minutes':45}
    await setup(hass,hass_storage,freezer,[p],local(26,7))
    await go_to(hass,freezer,local(26,7,15))
    hass.states.async_set(CLIMATE,'off',{'temperature':21})
    await hass.async_block_till_done()
    rec.calls.clear()
    await go_to(hass,freezer,local(26,7,30))
    assert rec.calls==[]
    await go_to(hass,freezer,local(26,8))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})


@pytest.mark.parametrize('answer_minutes,expected_hour,expected_minute',[(120,7,0),(30,7,30),(0,8,0),(None,7,15)])
async def test_ihp_answer_cap_zero_and_fallback(hass,hass_storage,freezer,monkeypatch,answer_minutes,expected_hour,expected_minute):
    rec=Recorder(hass)
    p=program();p['anticipation']={'mode':'automatic','minutes':45}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,6))
    engine.store.config['anticipation']={'enabled':True,'max_lead_minutes':60}
    monkeypatch.setattr(engine.anticipation,'devices',lambda:[{'entity_id':'sensor.ihp','thermostat':CLIMATE,'enabled':True}])
    requests=[]
    async def calculate(call):
        requests.append(dict(call.data))
        return {'anticipated_start_time':(call.data['target_time']-timedelta(minutes=answer_minutes)).isoformat() if answer_minutes is not None else None,'confidence_level':0.9}
    hass.services.async_register('intelligent_heating_pilot','calculate_anticipated_start_time',calculate,supports_response=SupportsResponse.ONLY)
    await engine.async_recompute('modification')
    rec.calls.clear()
    await go_to(hass,freezer,local(26,7))
    await go_to(hass,freezer,local(26,expected_hour,expected_minute))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})
    assert requests[-1]['target_temp']==21


@pytest.mark.parametrize('value',[True,-1,1441,'45'])
def test_lead_rejects_invalid_values(value):
    import voluptuous as vol
    with pytest.raises(vol.Invalid):
        ANTICIPATION({'mode':'fixed','minutes':value})


async def test_preset_uses_published_temperature_without_guessing(hass):
    hass.states.async_set(CLIMATE,'heat',{'preset_temperatures':{'comfort_temp':19}})
    assert temperature(hass,CLIMATE,{'data':{'preset_mode':'comfort'}})==19
    assert temperature(hass,CLIMATE,{'data':{'preset_mode':'unknown'}}) is None
    assert ANTICIPATION_CONFIG({})=={'enabled':False,'max_lead_minutes':60,'ihp_devices':{}}


async def test_ihp_postponement_restores_normal_setting_then_restarts(hass,hass_storage,freezer,monkeypatch):
    rec=Recorder(hass)
    p=program();p['anticipation']={'mode':'automatic'}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,6),config={'anticipation':{'enabled':True}})
    monkeypatch.setattr(engine.anticipation,'devices',lambda:[{'entity_id':'sensor.ihp','thermostat':CLIMATE,'enabled':True}])
    lead=[60]
    async def calculate(call):
        return {'anticipated_start_time':(call.data['target_time']-timedelta(minutes=lead[0])).isoformat()}
    hass.services.async_register('intelligent_heating_pilot','calculate_anticipated_start_time',calculate,supports_response=SupportsResponse.ONLY)
    await engine.async_recompute('modification')
    await go_to(hass,freezer,local(26,7))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})
    lead[0]=15
    await go_to(hass,freezer,local(26,7,15))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':15})
    await go_to(hass,freezer,local(26,7,45))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})


async def test_a_condition_change_during_the_anticipation_window_sends_nothing(hass,hass_storage,freezer):
    """The condition is read once at the anticipated start (spec § 5.6); a later change sends nothing."""
    rec=Recorder(hass)
    hass.states.async_set('input_boolean.home','off')
    condition={'condition':'state','entity_id':'input_boolean.home','state':'on'}
    p=program(slots=[slot('s','08:00','12:00',conditions=[condition])])
    p['anticipation']={'mode':'fixed','minutes':45}
    await setup(hass,hass_storage,freezer,[p],local(26,7))
    rec.calls.clear()
    await go_to(hass,freezer,local(26,7,15))
    assert rec.calls==[]
    hass.states.async_set('input_boolean.home','on')
    await hass.async_block_till_done()
    assert rec.calls==[]


async def test_intermediate_slot_does_not_replace_started_anticipation(hass,hass_storage,freezer):
    rec=Recorder(hass)
    first=slot('first','07:00','08:00','t19')
    first['anticipation']={'mode':'disabled'}
    p=program(slots=[first,slot('second','08:00','10:00','t21')])
    p['anticipation']={'mode':'fixed','minutes':90}
    await setup(hass,hass_storage,freezer,[p],local(26,6))
    await go_to(hass,freezer,local(26,6,30))
    rec.calls.clear()
    await go_to(hass,freezer,local(26,7))
    assert rec.calls==[]


@pytest.mark.parametrize('cancel',['pause','delete','vacation'])
async def test_cancelled_anticipation_returns_to_normal_behavior(hass,hass_storage,freezer,cancel):
    rec=Recorder(hass)
    p=program();p['anticipation']={'mode':'fixed','minutes':45}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,7))
    await go_to(hass,freezer,local(26,7,15))
    if cancel=='pause':
        await engine.async_set_enabled('office',False)
    elif cancel=='delete':
        for day in engine.store.programs[0]['profiles'][0]['days']:
            day.clear()
        await engine.async_config_changed()
    else:
        engine.store.config['vacation']=True
        await engine.async_recompute('vacation_on')
    await hass.async_block_till_done()
    assert engine.anticipation.records==[]
    assert rec.calls[-1] == ('climate.set_temperature', {'temperature': 21 if cancel == 'vacation' else 15})


@pytest.mark.parametrize('end_label',[None,'t15'])
async def test_anticipated_event_keeps_original_end_behavior(hass,hass_storage,freezer,end_label):
    rec=Recorder(hass)
    p=program(slots=[slot('s','08:00','09:00' if end_label else None,'t21',end_label=end_label)])
    p['anticipation']={'mode':'fixed','minutes':45}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,7))
    await go_to(hass,freezer,local(26,7,15))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})
    if end_label:
        assert engine.store.runtime['ends'][0]['at']==local(26,9).astimezone(UTC).isoformat()
    await go_to(hass,freezer,local(26,8))
    assert rec.calls[-1]==('climate.set_temperature',{'temperature':21})
    if end_label:
        await go_to(hass,freezer,local(26,9))
        assert rec.calls[-1]==('climate.set_temperature',{'temperature':15})


async def test_higher_priority_program_wins_over_manual_anticipation_hold(hass,hass_storage,freezer):
    rec = Recorder(hass)
    lower = program()
    lower['anticipation'] = {'mode':'fixed','minutes':60}
    higher = program('priority',slots=[slot('p','07:30','09:00','t19')],priority=1)
    await setup(hass,hass_storage,freezer,[lower,higher],local(26,6))
    await go_to(hass,freezer,local(26,7))
    hass.states.async_set(CLIMATE,'off',{'temperature':21})
    await hass.async_block_till_done()
    await go_to(hass,freezer,local(26,7,30))
    assert rec.calls[-1] == ('climate.set_temperature',{'temperature':19})


async def test_anticipated_state_survives_engine_restart(hass,hass_storage,freezer):
    from custom_components.weekly_planner.engine import PlannerEngine
    rec = Recorder(hass)
    p = program()
    p['anticipation'] = {'mode':'fixed','minutes':60}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,6))
    await go_to(hass,freezer,local(26,7))
    actual = engine.anticipation.records[0]['actual_start']
    await engine.async_stop()
    restarted = PlannerEngine(hass,engine.store,engine.options)
    await restarted.async_start()
    await go_to(hass,freezer,local(26,7,30))
    assert rec.calls[-1] == ('climate.set_temperature',{'temperature':21})
    assert restarted.anticipation.records[0]['actual_start'] == actual
    await restarted.async_stop()


async def test_two_thermostats_get_their_own_ihp_answer(hass,hass_storage,freezer,monkeypatch):
    Recorder(hass)
    second = 'climate.bedroom'
    hass.states.async_set(second,'heat',{'temperature':15})
    p = program(entities=[{'entity_id':CLIMATE,'default_label':'t15'}, {'entity_id':second,'default_label':'t15'}])
    p['anticipation'] = {'mode':'automatic'}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,6),config={'anticipation':{'enabled':True}})
    monkeypatch.setattr(engine.anticipation,'devices',lambda:[{'entity_id':'sensor.first','thermostat':CLIMATE,'enabled':True}, {'entity_id':'sensor.second','thermostat':second,'enabled':True}])
    async def calculate(call):
        lead = 60 if call.data['entity_id']=='sensor.first' else 30
        return {'anticipated_start_time':(call.data['target_time']-timedelta(minutes=lead)).isoformat()}
    hass.services.async_register('intelligent_heating_pilot','calculate_anticipated_start_time',calculate,supports_response=SupportsResponse.ONLY)
    await engine.async_recompute('modification')
    await go_to(hass,freezer,local(26,7))
    starts = {r['entity_id']:r['start'] for r in engine.anticipation.records}
    assert starts == {CLIMATE:local(26,7).astimezone(UTC).isoformat(), second:local(26,7,30).astimezone(UTC).isoformat()}


async def test_manual_override_is_kept_when_anticipation_is_cancelled(hass,hass_storage,freezer):
    rec = Recorder(hass)
    p = program()
    p['anticipation'] = {'mode':'fixed','minutes':60}
    engine = await setup(hass,hass_storage,freezer,[p],local(26,6))
    await go_to(hass,freezer,local(26,7))
    hass.states.async_set(CLIMATE,'off',{'temperature':21})
    await hass.async_block_till_done()
    rec.calls.clear()
    for day in p['profiles'][0]['days']:
        day.clear()
    await engine.async_config_changed()
    await hass.async_block_till_done()
    assert rec.calls == []


def _ihp(hass, engine, monkeypatch, lead=45, fail=False):
    monkeypatch.setattr(engine.anticipation, 'devices', lambda: [{'entity_id': 'sensor.ihp', 'thermostat': CLIMATE, 'enabled': True}])
    requests = []

    async def calculate(call):
        requests.append(dict(call.data))
        if fail:
            raise RuntimeError('silent')
        return {'anticipated_start_time': (call.data['target_time'] - timedelta(minutes=lead)).isoformat()}
    hass.services.async_register('intelligent_heating_pilot', 'calculate_anticipated_start_time', calculate,
                                 supports_response=SupportsResponse.ONLY)
    return requests


async def test_projection_outside_window_is_never_applied_then_becomes_firm(hass, hass_storage, freezer, monkeypatch):
    rec = Recorder(hass)
    p = program(); p['anticipation'] = {'mode': 'automatic'}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 3), config={'anticipation': {'enabled': True, 'max_lead_minutes': 60}})
    requests = _ihp(hass, engine, monkeypatch)
    await engine.async_recompute('modification')
    view = engine.anticipation.view()['predictions']
    assert [(r['projected'], r['source'], r['start']) for r in view] == [(True, 'ihp', local(26, 7, 15).astimezone(UTC).isoformat())]
    assert requests[-1]['target_temp'] == 21 and engine.anticipation.records == []
    assert not any(r['projected'] for r in engine.store.runtime['anticipation'])
    assert engine.anticipation.next_transition(local(26, 3)) == engine.anticipation.next_poll  # wakes for the poll, not for the estimate
    rec.calls.clear()
    await go_to(hass, freezer, local(26, 7, 30))  # past the estimated start, inside the window: firm record now
    assert [r['id'] for r in engine.anticipation.records] and rec.calls[-1] == ('climate.set_temperature', {'temperature': 21})
    assert not any(r.get('projected') and r['at'] == local(26, 8).astimezone(UTC).isoformat() for r in engine.anticipation.view()['predictions'])


async def test_projection_never_commands_the_thermostat(hass, hass_storage, freezer, monkeypatch):
    rec = Recorder(hass)
    p = program(); p['anticipation'] = {'mode': 'automatic'}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 3), config={'anticipation': {'enabled': True}})
    _ihp(hass, engine, monkeypatch, lead=200)
    await engine.async_recompute('modification')
    rec.calls.clear()
    assert engine.anticipation.projections and engine.anticipation.projections[0]['start'] == local(26, 7).astimezone(UTC).isoformat()
    await go_to(hass, freezer, local(26, 6, 59))
    assert rec.calls == []


async def test_projection_absent_when_ihp_is_silent_or_target_unknown(hass, hass_storage, freezer, monkeypatch):
    Recorder(hass)
    p = program(); p['anticipation'] = {'mode': 'automatic'}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 3), config={'anticipation': {'enabled': True}})
    requests = _ihp(hass, engine, monkeypatch, fail=True)
    await engine.async_recompute('modification')
    assert engine.anticipation.projections == [] and len(requests) == 1
    await engine.async_recompute('modification')
    assert len(requests) == 1  # one call per start and cycle, even when IHP is silent
    engine.anticipation._asked.clear()
    monkeypatch.setattr('custom_components.weekly_planner.anticipation.temperature', lambda *_: None)
    await engine.async_recompute('modification')
    assert engine.anticipation.projections == [] and len(requests) == 1  # unknown target: no call


async def test_fixed_projection_needs_no_call_and_disabled_global_asks_nothing(hass, hass_storage, freezer, monkeypatch):
    Recorder(hass)
    p = program(); p['anticipation'] = {'mode': 'fixed', 'minutes': 90}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 3))
    requests = _ihp(hass, engine, monkeypatch)
    await engine.async_recompute('modification')
    assert [(r['projected'], r['source']) for r in engine.anticipation.projections] == [(True, 'fixed')]
    assert requests == []
    p2 = program(); p2['anticipation'] = {'mode': 'automatic'}
    engine = await setup(hass, hass_storage, freezer, [p2], local(26, 3))
    requests = _ihp(hass, engine, monkeypatch)
    await engine.async_recompute('modification')
    assert engine.anticipation.projections == [] and requests == []


def test_a_native_schedule_that_only_calculates_is_not_a_second_actor():
    from custom_components.weekly_planner.anticipation import _acts_on_its_own
    assert _acts_on_its_own({}) is False
    assert _acts_on_its_own({'scheduler_entities': ['schedule.bureau']}) is False
    assert _acts_on_its_own({'scheduler_entities': ['schedule.bureau'], 'native_schedule_drive': True}) is True
    assert _acts_on_its_own({'scheduler_entities': ['switch.schedule_heating']}) is True
    assert _acts_on_its_own({'wake_up_sources': [{'entity_id': 'sensor.alarm'}]}) is True


async def test_fixed_anticipation_never_adds_a_second_actor_when_ihp_drives_the_thermostat(hass, hass_storage, freezer, monkeypatch):
    from custom_components.weekly_planner.anticipation import Anticipation
    monkeypatch.setattr(Anticipation, 'devices', lambda self: [{
        'entity_id': 'sensor.ihp', 'thermostat': CLIMATE, 'enabled': True, 'name': 'ihp',
        'preset_temperatures': {}, 'conflicting_sources': True}])
    rec = Recorder(hass)
    p = program()
    p['anticipation'] = {'mode': 'fixed', 'minutes': 45}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 5))
    rec.calls.clear()
    await go_to(hass, freezer, local(26, 8) - timedelta(minutes=45))
    assert not engine.anticipation.records and not [c for c in rec.calls if c[0] == 'climate.set_temperature']


def decision(engine, day: str, slot_id: str = 's') -> str | None:
    found = engine.store.runtime.get('condition_decisions', {}).get(day, {}).get('office', {}).get(slot_id)
    return found['outcome'] if found else None


def conditional_program(start='08:00', end='12:00', minutes=45):
    p = program(slots=[slot('s', start, end, conditions=[AT_HOME])])
    p['anticipation'] = {'mode': 'fixed', 'minutes': minutes}
    return p


@pytest.mark.parametrize(('home', 'expected', 'calls'), [('on', 'started', {21}), ('off', 'skipped', set())])
async def test_the_condition_of_an_anticipated_slot_is_read_at_the_anticipated_start(
        hass, hass_storage, freezer, home, expected, calls):
    rec = Recorder(hass)
    hass.states.async_set(HOME, 'off')
    engine = await setup(hass, hass_storage, freezer, [conditional_program()], local(26, 7))
    rec.calls.clear()
    await go_to(hass, freezer, local(26, 7, 10))
    hass.states.async_set(HOME, home)  # true only between the anticipated start and the nominal start for 'on'
    await hass.async_block_till_done()
    assert decision(engine, '2026-10-26') is None  # not read before the anticipated start (07:15)
    await go_to(hass, freezer, local(26, 7, 15))
    assert decision(engine, '2026-10-26') == expected
    hass.states.async_set(HOME, 'off' if home == 'on' else 'on')
    await go_to(hass, freezer, local(26, 8))
    assert {d['temperature'] for n, d in rec.calls if n == 'climate.set_temperature'} == calls
    assert decision(engine, '2026-10-26') == expected  # the nominal start does not read again


async def test_the_earliest_device_reads_for_every_device(hass, hass_storage, freezer, monkeypatch):
    rec = Recorder(hass)
    hass.states.async_set(HALL, 'heat', {'temperature': 10})
    hass.states.async_set(HOME, 'on')
    p = program(slots=[slot('s', '08:00', '12:00', conditions=[AT_HOME])],
                entities=[{'entity_id': e, 'default_label': 't15', 'label_overrides': {}} for e in (CLIMATE, HALL)])
    p['anticipation'] = {'mode': 'automatic'}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 6),
                         config={'anticipation': {'enabled': True, 'max_lead_minutes': 60}})
    monkeypatch.setattr(engine.anticipation, 'devices', lambda: [
        {'entity_id': 'sensor.ihp_office', 'thermostat': CLIMATE, 'enabled': True},
        {'entity_id': 'sensor.ihp_hall', 'thermostat': HALL, 'enabled': True}])
    lead = {'sensor.ihp_office': 45, 'sensor.ihp_hall': 20}

    async def calculate(call):
        minutes = lead[call.data['entity_id']]
        return {'anticipated_start_time': (call.data['target_time'] - timedelta(minutes=minutes)).isoformat(),
                'confidence_level': 0.9}
    hass.services.async_register('intelligent_heating_pilot', 'calculate_anticipated_start_time', calculate,
                                 supports_response=SupportsResponse.ONLY)
    await engine.async_recompute('modification')
    rec.calls.clear()
    await go_to(hass, freezer, local(26, 7, 15))  # the office starts first and reads for both devices
    assert decision(engine, '2026-10-26') == 'started'
    warm = lambda: [d for n, d in rec.calls if n == 'climate.set_temperature' and d['temperature'] == 21]
    assert len(warm()) == 1  # the office only
    hass.states.async_set(HOME, 'off')
    await go_to(hass, freezer, local(26, 7, 40))
    assert len(warm()) == 2  # the hall starts at 07:40 on the office decision, not on the condition now


async def test_a_skipped_slot_cancels_its_anticipation_its_estimates_and_its_ihp_calls(
        hass, hass_storage, freezer, monkeypatch):
    rec = Recorder(hass)
    hass.states.async_set(HOME, 'off')
    p = program(slots=[slot('s', '08:00', '12:00', conditions=[AT_HOME])])
    p['anticipation'] = {'mode': 'automatic'}
    engine = await setup(hass, hass_storage, freezer, [p], local(26, 6),
                         config={'anticipation': {'enabled': True, 'max_lead_minutes': 60}})
    monkeypatch.setattr(engine.anticipation, 'devices',
                        lambda: [{'entity_id': 'sensor.ihp', 'thermostat': CLIMATE, 'enabled': True}])
    requests = []

    async def calculate(call):
        requests.append(dict(call.data))
        return {'anticipated_start_time': (call.data['target_time'] - timedelta(minutes=45)).isoformat(),
                'confidence_level': 0.9}
    hass.services.async_register('intelligent_heating_pilot', 'calculate_anticipated_start_time', calculate,
                                 supports_response=SupportsResponse.ONLY)
    await engine.async_recompute('modification')
    assert requests  # the estimate asked before the decision
    rec.calls.clear()
    await go_to(hass, freezer, local(26, 7, 15))
    assert decision(engine, '2026-10-26') == 'skipped'
    asked = len(requests)
    await go_to(hass, freezer, local(26, 7, 50))
    assert (rec.calls, engine.anticipation.records, engine.anticipation.projections) == ([], [], [])
    assert len(requests) == asked


async def test_a_start_anticipated_the_day_before_is_keyed_on_the_date_of_the_slot(hass, hass_storage, freezer):
    rec = Recorder(hass)
    hass.states.async_set(HOME, 'off')
    engine = await setup(hass, hass_storage, freezer,
                         [conditional_program('00:30', '02:00')], local(25, 23, 0))
    rec.calls.clear()
    await go_to(hass, freezer, local(25, 23, 45))  # Sunday evening, 00:30 Monday less 45 minutes
    assert decision(engine, '2026-10-26') == 'skipped'
    assert decision(engine, '2026-10-25') is None
    await go_to(hass, freezer, local(26, 1))
    assert [d for n, d in rec.calls if n == 'climate.set_temperature' and d['temperature'] == 21] == []
