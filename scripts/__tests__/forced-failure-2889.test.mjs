import { test } from 'node:test';
import assert from 'node:assert/strict';

test( 'forced failure for #2889', () => assert.fail() );
