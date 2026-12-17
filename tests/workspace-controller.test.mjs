import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceController} from '../assets/js/ui/workspace-controller.js';
test('workspace controller isolates state and uses live storage key',()=>{let key='a';const deps={createRenderCache:()=>new Map(),getLayoutStorageKey:()=>key};const a=createWorkspaceController(deps),b=createWorkspaceController(deps);a.workspace.active='card';assert.equal(b.workspace.active,null);assert.equal(a.workspaceKey(),'cardMapWorkspace:v2:a');key='b';assert.equal(a.workspaceKey(),'cardMapWorkspace:v2:b');});
