import assert from 'node:assert/strict';
import test from 'node:test';
import {filterPortfolio,portfolioInterval,portfolioMonthDays,validPortfolioDate} from '../src/features/events/event-portfolio.ts';
const filters={query:'',status:'',from:'',through:'',timezone:'Europe/Sarajevo',includeUndated:false};
const event=(id,startsAt,endsAt,extra={})=>({eventId:id,eventCode:'CODE-'+id,title:'Synthetic event '+id,status:'draft',startsAt,endsAt,...extra});
const ordinary=event('a','2031-01-18T10:00:00Z','2031-01-18T12:00:00Z');
test('search and lifecycle compose over only supplied authorized events without changing source order or values',()=>{
 const rows=[ordinary,event('b',null,null,{title:'Synthetic conference',status:'completed'})],before=structuredClone(rows);
 assert.deepEqual(filterPortfolio(rows,{...filters,query:' code-A ',status:'draft'}).events,[ordinary]);
 assert.deepEqual(filterPortfolio(rows,{...filters,query:'conference',status:'draft'}).events,[]);
 assert.deepEqual(filterPortfolio(rows,{...filters,query:'CONFERENCE',status:'completed'}).events,[rows[1]]);
 assert.deepEqual(rows,before);
});
test('date overlap uses the selected timezone and excludes the next day at an exact midnight end',()=>{
 const midnight=event('night','2031-01-18T22:30:00Z','2031-01-18T23:00:00Z');
 assert.deepEqual(portfolioInterval(midnight,'Europe/Sarajevo'),{from:'2031-01-18',through:'2031-01-18'});
 assert.deepEqual(filterPortfolio([midnight],{...filters,from:'2031-01-19',through:'2031-01-19'}).events,[]);
 const across=event('across','2031-01-18T23:30:00Z','2031-01-19T00:15:00Z');
 assert.deepEqual(filterPortfolio([across],{...filters,from:'2031-01-19',through:'2031-01-19'}).events,[across]);
 assert.deepEqual(filterPortfolio([across],{...filters,timezone:'America/New_York',from:'2031-01-19',through:'2031-01-19'}).events,[]);
});
test('multi-day and DST-transition intervals overlap each actual calendar day, with one-sided ranges supported',()=>{
 const long=event('long','2031-03-29T23:30:00Z','2031-03-31T22:00:00Z');
 assert.deepEqual(portfolioInterval(long,'Europe/Sarajevo'),{from:'2031-03-30',through:'2031-03-31'});
 for(const day of ['2031-03-30','2031-03-31'])assert.deepEqual(filterPortfolio([long],{...filters,from:day,through:day}).events,[long]);
 assert.deepEqual(filterPortfolio([long],{...filters,from:'2031-04-01'}).events,[]);
 assert.deepEqual(filterPortfolio([long],{...filters,through:'2031-03-29'}).events,[]);
});
test('sub-millisecond stored precision distinguishes a midnight ending from a tiny extension into the next day',()=>{
 const exact=event('exact','2031-01-18T22:30:00Z','2031-01-18T23:00:00.000000Z');
 const extended={...exact,endsAt:'2031-01-18T23:00:00.000001Z'};
 assert.deepEqual(portfolioInterval(exact,'Europe/Sarajevo'),{from:'2031-01-18',through:'2031-01-18'});
 assert.deepEqual(portfolioInterval(extended,'Europe/Sarajevo'),{from:'2031-01-18',through:'2031-01-19'});
 assert.deepEqual(portfolioInterval(event('tiny','2031-01-18T23:00:00.000001Z','2031-01-18T23:00:00.000002Z'),'Europe/Sarajevo'),{from:'2031-01-19',through:'2031-01-19'});
});
test('unknown or malformed schedules remain distinct and require explicit inclusion in dated results',()=>{
 const rows=[event('none',null,null),event('bad','nonsense','2031-01-18T12:00:00Z'),event('reversed','2031-01-18T12:00:00Z','2031-01-18T11:00:00Z')];
 assert.deepEqual(filterPortfolio(rows,filters).events,rows);
 assert.deepEqual(filterPortfolio(rows,{...filters,from:'2031-01-18'}).events,[]);
 assert.deepEqual(filterPortfolio(rows,{...filters,from:'2031-01-18',includeUndated:true}).events,rows);
});
test('invalid ranges and zones produce an invalid result rather than claiming zero matching events',()=>{
 for(const overrides of [{timezone:'Unknown/Zone'},{timezone:''},{from:'2031-02-29'},{through:'2031-02-30'},{from:'2032-01-02',through:'2032-01-01'}])assert.deepEqual(filterPortfolio([ordinary],{...filters,...overrides}),{valid:false,events:[]});
 assert.equal(validPortfolioDate('2032-02-29'),true);assert.equal(validPortfolioDate('2031-02-29'),false);
});
test('calendar days are stable ISO dates with locale week starts, leap days and year rollover',()=>{
 const monday=portfolioMonthDays('2032-02',true),sunday=portfolioMonthDays('2032-02',false);
 assert.equal(monday.length,42);assert.equal(new Set(monday).size,42);assert.equal(new Date(monday[0]+'T12:00Z').getUTCDay(),1);assert.equal(new Date(sunday[0]+'T12:00Z').getUTCDay(),0);assert.ok(monday.includes('2032-02-29'));
 assert.ok(portfolioMonthDays('2031-12',true).some(day=>day.startsWith('2032-01')));
 assert.deepEqual(portfolioMonthDays('2031-13',true),[]);assert.deepEqual(portfolioMonthDays('invalid',true),[]);
});
