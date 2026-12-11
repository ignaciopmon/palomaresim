import test from 'node:test';
import assert from 'node:assert/strict';
import { streetIndex, streetCrossings } from '../src/street-space.js';

function crossingFixture(holes = [], points = [[0,-2],[0,2]]) {
  const town = {
    roadway: [{p:[[-20,-5],[20,-5],[20,5],[-20,5]], h:holes}],
    roads: [
      {k:'residential',p:[[-20,-2],[20,-2]]},
      {k:'residential',p:[[20,2],[-20,2]]},
    ],
    pois: points.map(p => ({k:'crossing',p})),
  };
  return streetCrossings(town,streetIndex(town));
}

test('dos sentidos del mismo paso comparten el centro y el ancho total', () => {
  const crossings = crossingFixture();
  assert.equal(crossings.length,1);
  const c = crossings[0];
  assert.ok(c.paired);
  assert.equal(c.px,0);
  assert.equal(c.pz,0);
  assert.equal(c.half,5);
});

test('la isleta deja dos pasos independientes y sin franjas en el refugio', () => {
  const crossings = crossingFixture([[[-4,-.7],[4,-.7],[4,.7],[-4,.7]]]);
  assert.equal(crossings.length,2);
  for (const c of crossings) {
    assert.ok(!c.paired);
    assert.ok(Math.abs(Math.abs(c.pz)-c.half-.7)<1e-6);
  }
});

test('dos pasos sucesivos en una calle siguen siendo independientes', () => {
  assert.equal(crossingFixture([],[[0,-2],[8,-2]]).length,2);
});

test('un nodo en el interior de la glorieta no genera pintura', () => {
  const island = [[-4,-3],[4,-3],[4,3],[-4,3]];
  assert.deepEqual(crossingFixture([island]),[]);
});
