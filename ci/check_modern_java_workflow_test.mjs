import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), '..');
const checkerPath = path.join(repoRoot, 'ci', 'check_modern_java_workflow.mjs');
const artifactToolPath = path.join(repoRoot, 'ci', 'modern_java_runtime_artifact.mjs');
const runtimeSelfTestPath = path.join(repoRoot, 'ci', 'modern_java_runtime_self_test.mjs');
const shardRunnerPath = path.join(repoRoot, 'ci', 'run_modern_java_smoke_shard.mjs');
const compilerInputToolPath = path.join(repoRoot, 'ci', 'prepare_modern_java_compiler_inputs.mjs');
const realWorkflow = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'modern-java.yml'), 'utf8');
const realCompilerLock = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'ci', 'modern_java_compiler_inputs.lock.json'), 'utf8')
);
const realCompilerInputTool = fs.readFileSync(compilerInputToolPath, 'utf8');
const initializationUnitCommand = 'node --test ci/class_initialization_test.cjs ci/interface_invocation_initialization_test.cjs ci/java_initialization_contract_test.mjs';
const verificationUnits = [
  'ci/bytecode_structure_test.cjs',
  'ci/bytecode_type_test.cjs',
  'ci/verification_relations_test.cjs',
  'ci/verification_exception_boundary_test.cjs',
  'ci/class_verification_test.cjs',
  'ci/verification_loader_failure_test.cjs',
  'ci/class_verification_integration_test.cjs',
  'ci/modern_overlay_verification_test.cjs',
  'ci/unsafe_allocation_verification_test.cjs',
  'ci/reflection_invocation_verification_test.cjs',
  'ci/lambda_verification_test.cjs',
  'ci/reflection_adapters_test.cjs',
  'ci/java_bytecode_verification_contract_test.mjs',
];
const verificationUnitCommand = `node --test ${verificationUnits.join(' ')}`;
const verificationRunnerCommand = 'node ci/java_bytecode_verification_test.mjs --browser';
const derivationUnits = [
  'ci/class_derivation_test.cjs',
  'ci/class_loader_derivation_test.cjs',
  'ci/lookup_class_metadata_test.cjs',
  'ci/java_class_derivation_contract_test.mjs',
];
const derivationUnitCommand = `node --test ${derivationUnits.join(' ')}`;
const derivationRunnerCommand = 'node ci/java_class_derivation_test.mjs --browser';
const loadingConstraintUnits = [
  'ci/loading_constraints_test.cjs',
  'ci/class_loading_constraints_test.cjs',
  'ci/member_loading_constraints_test.cjs',
  'ci/class_preparation_test.cjs',
  'ci/method_selection_test.cjs',
  'ci/java_loading_constraints_contract_test.mjs',
];
const loadingConstraintUnitCommand = `node --test ${loadingConstraintUnits.join(' ')}`;
const loadingConstraintRunnerCommand = 'node ci/java_loading_constraints_test.mjs --browser';
const memberResolutionUnits = [
  'ci/class_member_resolution_test.cjs',
  'ci/java_member_resolution_contract_test.mjs',
];
const memberResolutionUnitCommand = `node --test ${memberResolutionUnits.join(' ')}`;
const memberResolutionRunnerCommand = 'node ci/java_member_resolution_test.mjs --browser';
const memberAccessUnits = [
  'ci/symbolic_resolution_test.cjs',
  'ci/class_access_test.cjs',
  'ci/java_member_access_contract_test.mjs',
];
const memberAccessUnitCommand = `node --test ${memberAccessUnits.join(' ')}`;
const memberAccessRunnerCommand = 'node ci/java_member_access_test.mjs --browser';
const invocationEvolutionUnits = [
  'ci/method_selection_test.cjs',
  'ci/opcode_member_kind_test.cjs',
  'ci/java_invocation_evolution_contract_test.mjs',
];
const invocationEvolutionUnitCommand = `node --test ${invocationEvolutionUnits.join(' ')}`;
const invocationEvolutionRunnerCommand = 'node ci/java_invocation_evolution_test.mjs --browser';
const coreSemanticsUnits = ['ci/jvm_float_precision_test.cjs', 'ci/jvm_float_to_long_test.cjs',
  'ci/array_store_semantics_test.cjs', 'ci/athrow_semantics_test.cjs', 'ci/nominal_constant_interfaces_test.cjs', 'ci/java_core_bytecode_test.mjs',
  'ci/java_core_stack_forms_contract_test.mjs', 'ci/java_core_semantics_contract_test.mjs'];
const coreSemanticsUnitCommand = `node --test ${coreSemanticsUnits.join(' ')}`;
const coreSemanticsRunnerCommand = 'node ci/java_core_semantics_test.mjs --browser';
const recordSemanticsUnits = ['ci/record_component_native_test.cjs', 'ci/annotated_wildcard_bounds_test.cjs', 'ci/record_object_methods_test.cjs',
  'ci/java_record_semantics_contract_test.mjs'];
const recordSemanticsUnitCommand = `node --test ${recordSemanticsUnits.join(' ')}`;
const recordSemanticsRunnerCommand = 'node ci/java_record_semantics_test.mjs --browser';
const sealedSemanticsUnits = ['ci/sealed_class_derivation_test.cjs', 'ci/sealed_class_reflection_test.cjs',
  'ci/java_sealed_semantics_contract_test.mjs', 'ci/native_return_boundary_test.cjs'];
const sealedSemanticsUnitCommand = `node --test ${sealedSemanticsUnits.join(' ')}`;
const sealedSemanticsRunnerCommand = 'node ci/java_sealed_semantics_test.mjs --browser';
const finalLanguageUnits = ['ci/java_final_language_metadata_contract_test.mjs', 'ci/java_final_language_harness_contract_test.mjs',
  'ci/java_final_language_retained_contract_test.mjs'];
const finalLanguageUnitCommand = `node --test ${finalLanguageUnits.join(' ')}`;
const finalLanguageRunnerCommand = 'node ci/java_final_language_test.mjs --browser';
const finalLanguageRetainedRunnerCommand = 'node ci/java_final_language_retained_test.mjs --browser';
const methodHandleCoreUnits = ['ci/java_methodhandle_core_contract_test.mjs'];
const methodHandleCoreUnitCommand = `node --test ${methodHandleCoreUnits.join(' ')}`;
const methodHandleCoreRunnerCommand = 'node ci/java_methodhandle_core_test.mjs --browser';
const methodHandleCollectionUnits = ['ci/java_methodhandle_collection_contract_test.mjs'];
const methodHandleCollectionUnitCommand = `node --test ${methodHandleCollectionUnits.join(' ')}`;
const methodHandleCollectionRunnerCommand = 'node ci/java_methodhandle_collection_test.mjs --browser';
const varHandleUnits = ['ci/java_methodhandle_varhandle_contract_test.mjs', 'ci/varhandle_storage_test.cjs',
  'ci/varhandle_linkage_test.cjs', 'ci/varhandle_native_boundary_test.cjs', 'ci/varhandle_api_metadata_test.cjs'];
const varHandleUnitCommand = `node --test ${varHandleUnits.join(' ')}`;
const varHandleRunnerCommand = 'node ci/java_methodhandle_varhandle_test.mjs --browser';
const bootstrapUnits = ['ci/java_methodhandle_bootstrap_contract_test.mjs', 'ci/bootstrap_linkage_test.cjs'];
const bootstrapUnitCommand = `node --test ${bootstrapUnits.join(' ')}`;
const bootstrapRunnerCommand = 'node ci/java_methodhandle_bootstrap_test.mjs --browser';
const hiddenClassUnits = ['ci/java_methodhandle_hidden_class_contract_test.mjs', 'ci/hidden_class_runtime_test.cjs',
  'ci/hidden_class_metadata_test.cjs', 'ci/hidden_class_entry_guard_test.cjs'];
const hiddenClassUnitCommand = `node --test ${hiddenClassUnits.join(' ')}`;
const hiddenClassRunnerCommand = 'node ci/java_methodhandle_hidden_class_test.mjs --browser';
const nominalConstantUnits = ['ci/java_methodhandle_nominal_constant_contract_test.mjs', 'ci/nominal_constant_runtime_test.cjs',
  'ci/nominal_constant_overlays_test.cjs', 'ci/nominal_type_metadata_test.cjs', 'ci/nominal_handle_metadata_test.cjs'];
const nominalConstantUnitCommand = `node --test ${nominalConstantUnits.join(' ')}`;
const nominalConstantRunnerCommand = 'node ci/java_methodhandle_nominal_constant_test.mjs --browser';
const classFileApiUnits = ['ci/java_classfile_api_contract_test.mjs', 'ci/classfile_api_metadata_test.cjs'];
const classFileApiUnitCommand = `node --test ${classFileApiUnits.join(' ')}`;
const classFileApiRunnerCommand = 'node ci/java_classfile_api_test.mjs --browser';
const classFileControlFlowUnits = ['ci/java_classfile_controlflow_contract_test.mjs'];
const classFileControlFlowUnitCommand = `node --test ${classFileControlFlowUnits.join(' ')}`;
const classFileControlFlowRunnerCommand = 'node ci/java_classfile_controlflow_test.mjs --browser';
const classFileExtendedUnits = ['ci/java_classfile_extended_contract_test.mjs','ci/classfile_extended_metadata_test.cjs'];
const classFileExtendedUnitCommand = `node --test ${classFileExtendedUnits.join(' ')}`;
const classFileExtendedRunnerCommand = 'node ci/java_classfile_extended_test.mjs --browser';
const classFileHierarchyUnits = ['ci/java_classfile_hierarchy_contract_test.mjs','ci/classfile_hierarchy_metadata_test.cjs','ci/classfile_constant_instruction_test.cjs'];
const classFileHierarchyUnitCommand = `node --test ${classFileHierarchyUnits.join(' ')}`;
const classFileHierarchyRunnerCommand = 'node ci/java_classfile_hierarchy_test.mjs --browser';
const classFileInstructionsUnits = ['ci/java_classfile_instructions_contract_test.mjs','ci/classfile_memory_instruction_test.cjs','ci/classfile_instruction_writer_test.cjs','ci/classfile_instruction_frame_policy_test.cjs'];
const classFileInstructionsUnitCommand = `node --test --test-concurrency=2 ${classFileInstructionsUnits.join(' ')}`;
const classFileInstructionsRunnerCommand = 'node ci/java_classfile_instructions_test.mjs --browser';
const classFileDebugUnits = ['ci/java_classfile_debug_contract_test.mjs','ci/classfile_debug_instruction_test.cjs','ci/classfile_debug_reader_test.cjs'];
const classFileDebugUnitCommand = `node --test --test-concurrency=2 ${classFileDebugUnits.join(' ')}`;
const classFileDebugRunnerCommand = 'node ci/java_classfile_debug_test.mjs --browser';
const classFileDeclarationsUnits = ['ci/java_classfile_declarations_contract_test.mjs','ci/classfile_signature_tree_test.cjs',
  'ci/classfile_annotation_test.cjs','ci/classfile_annotation_constant_pool_test.cjs','ci/classfile_annotation_attributes_test.cjs',
  'ci/classfile_type_annotation_test.cjs','ci/classfile_type_annotation_attributes_test.cjs','ci/classfile_metadata_attributes_test.cjs',
  'ci/classfile_block_builder_test.cjs','ci/classfile_stateful_transform_test.cjs','ci/classfile_output_test.cjs',
  'ci/classfile_module_pool_test.cjs','ci/classfile_module_attributes_test.cjs','ci/classfile_class_entry_test.cjs','ci/classfile_public_abi_test.cjs'];
const classFileDeclarationsUnitCommand = `node --test --test-concurrency=2 ${classFileDeclarationsUnits.join(' ')}`;
const classFileDeclarationsRunnerCommand = 'node ci/java_classfile_declarations_test.mjs --browser';
const classFileStructuralUnits = ['ci/java_classfile_structural_contract_test.mjs','ci/classfile_legacy_test.cjs',
  'ci/classfile_special_invoke_test.cjs','ci/classfile_structural_debug_test.cjs'];
const classFileStructuralUnitCommand = `node --test --test-concurrency=2 ${classFileStructuralUnits.join(' ')}`;
const classFileStructuralRunnerCommand = 'node ci/java_classfile_structural_test.mjs --browser';
const classFileVerifierUnits = ['ci/java_classfile_verifier_contract_test.mjs','ci/classfile_verifier_phase_test.cjs'];
const classFileVerifierUnitCommand = `node --test --test-concurrency=1 ${classFileVerifierUnits.join(' ')}`;
const classFileVerifierRunnerCommand = 'node ci/java_classfile_verifier_test.mjs --browser';
const classFileParserUnits = ['ci/java_classfile_parser_contract_test.mjs',
  'ci/classfile_parser_contract_test.mjs','ci/classfile_counter_contract_test.mjs'];
const classFileParserUnitCommand = `node --test --test-concurrency=1 ${classFileParserUnits.join(' ')}`;
const classFileParserRunnerCommand = 'node ci/java_classfile_parser_test.mjs --browser';
const classFileSealingUnits = ['ci/java_classfile_sealing_contract_test.mjs'];
const classFileSealingUnitCommand = `node --test --test-concurrency=1 ${classFileSealingUnits.join(' ')}`;
const classFileSealingRunnerCommand = 'node ci/java_classfile_sealing_test.mjs --browser';
const executionMemoryUnits = ['ci/java_execution_memory_contract_test.mjs'];
const executionMemoryUnitCommand = `node --test --test-concurrency=1 ${executionMemoryUnits.join(' ')}`;
const executionMemoryRunnerCommand = 'node ci/java_execution_memory_test.mjs --browser';
const threadLifecycleUnits = ['ci/java_thread_lifecycle_contract_test.mjs'];
const threadLifecycleUnitCommand = `node --test --test-concurrency=1 ${threadLifecycleUnits.join(' ')}`;
const threadLifecycleRunnerCommand = 'node ci/java_thread_lifecycle_test.mjs --browser';
const concurrentLibrariesUnits = ['ci/java_concurrent_libraries_contract_test.mjs'];
const concurrentLibrariesUnitCommand = `node --test --test-concurrency=1 ${concurrentLibrariesUnits.join(' ')}`;
const concurrentLibrariesRunnerCommand = 'node ci/java_concurrent_libraries_test.mjs --browser';
const referenceLifecycleUnits = ['ci/java_reference_lifecycle_contract_test.mjs'];
const referenceLifecycleUnitCommand = `node --test --test-concurrency=1 ${referenceLifecycleUnits.join(' ')}`;
const referenceLifecycleRunnerCommand = 'node ci/java_reference_lifecycle_test.mjs --browser';
const partialMultianewarrayUnitCommand = 'node --test ci/partial_multianewarray_regression_test.cjs';
const memberGates = [
  {name: 'member resolution', units: memberResolutionUnits, unitCommand: memberResolutionUnitCommand,
    runnerCommand: memberResolutionRunnerCommand, stepId: 'java_member_resolution',
    ledger: 'build/java-member-resolution-results.json', timeout: 20},
  {name: 'member access', units: memberAccessUnits, unitCommand: memberAccessUnitCommand,
    runnerCommand: memberAccessRunnerCommand, stepId: 'java_member_access',
    ledger: 'build/java-member-access-results.json', timeout: 25},
  {name: 'invocation evolution', units: invocationEvolutionUnits, unitCommand: invocationEvolutionUnitCommand,
    runnerCommand: invocationEvolutionRunnerCommand, stepId: 'java_invocation_evolution',
    ledger: 'build/java-invocation-evolution-results.json', timeout: 20},
  {name: 'core semantics', units: coreSemanticsUnits, unitCommand: coreSemanticsUnitCommand,
    runnerCommand: coreSemanticsRunnerCommand, stepId: 'java_core_semantics',
    ledger: 'build/java-core-semantics-results.json', timeout: 45},
  {name: 'record semantics', units: recordSemanticsUnits, unitCommand: recordSemanticsUnitCommand,
    runnerCommand: recordSemanticsRunnerCommand, stepId: 'java_record_semantics',
    ledger: 'build/java-record-semantics-results.json', timeout: 30},
  {name: 'sealed semantics', units: sealedSemanticsUnits, unitCommand: sealedSemanticsUnitCommand,
    runnerCommand: sealedSemanticsRunnerCommand, stepId: 'java_sealed_semantics',
    ledger: 'build/java-sealed-semantics-results.json', timeout: 40},
  {name: 'final language', units: finalLanguageUnits, unitCommand: finalLanguageUnitCommand,
    runnerCommand: finalLanguageRunnerCommand, stepId: 'java_final_language',
    ledger: 'build/java-final-language-results.json', timeout: 60},
  {name: 'retained final language', units: [], runnerCommand: finalLanguageRetainedRunnerCommand,
    stepId: 'java_final_language_retained', ledger: 'build/java-final-language-retained-results.json', timeout: 70},
  {name: 'method handle core', units: methodHandleCoreUnits, unitCommand: methodHandleCoreUnitCommand,
    runnerCommand: methodHandleCoreRunnerCommand, stepId: 'java_methodhandle_core',
    ledger: 'build/java-methodhandle-core-results.json', timeout: 40},
  {name: 'method handle collection', units: methodHandleCollectionUnits, unitCommand: methodHandleCollectionUnitCommand,
    runnerCommand: methodHandleCollectionRunnerCommand, stepId: 'java_methodhandle_collection',
    ledger: 'build/java-methodhandle-collection-results.json', timeout: 40},
  {name: 'VarHandle execution', units: varHandleUnits, unitCommand: varHandleUnitCommand,
    runnerCommand: varHandleRunnerCommand, stepId: 'java_methodhandle_varhandle',
    ledger: 'build/java-methodhandle-varhandle-results.json', timeout: 40},
  {name: 'user bootstrap', units: bootstrapUnits, unitCommand: bootstrapUnitCommand,
    runnerCommand: bootstrapRunnerCommand, stepId: 'java_methodhandle_bootstrap',
    ledger: 'build/java-methodhandle-bootstrap-results.json', timeout: 40},
  {name: 'hidden class', units: hiddenClassUnits, unitCommand: hiddenClassUnitCommand,
    runnerCommand: hiddenClassRunnerCommand, stepId: 'java_methodhandle_hidden_class',
    ledger: 'build/java-methodhandle-hidden-class-results.json', timeout: 40},
  {name: 'nominal constant', units: nominalConstantUnits, unitCommand: nominalConstantUnitCommand,
    runnerCommand: nominalConstantRunnerCommand, stepId: 'java_methodhandle_nominal_constant',
    ledger: 'build/java-methodhandle-nominal-constant-results.json', timeout: 40},
  {name: 'public class-file API', units: classFileApiUnits, unitCommand: classFileApiUnitCommand,
    runnerCommand: classFileApiRunnerCommand, stepId: 'java_classfile_api',
    ledger: 'build/java-classfile-api-results.json', timeout: 40},
  {name: 'class-file control-flow', units: classFileControlFlowUnits, unitCommand: classFileControlFlowUnitCommand,
    runnerCommand: classFileControlFlowRunnerCommand, stepId: 'java_classfile_controlflow',
    ledger: 'build/java-classfile-controlflow-results.json', timeout: 40},
  {name: 'class-file extended', units: classFileExtendedUnits, unitCommand: classFileExtendedUnitCommand,
    runnerCommand: classFileExtendedRunnerCommand, stepId: 'java_classfile_extended',
    ledger: 'build/java-classfile-extended-results.json', timeout: 40},
  {name: 'class-file hierarchy', units: classFileHierarchyUnits, unitCommand: classFileHierarchyUnitCommand,
    runnerCommand: classFileHierarchyRunnerCommand, stepId: 'java_classfile_hierarchy',
    ledger: 'build/java-classfile-hierarchy-results.json', timeout: 40},
  {name: 'class-file instructions', units: classFileInstructionsUnits, unitCommand: classFileInstructionsUnitCommand,
    runnerCommand: classFileInstructionsRunnerCommand, stepId: 'java_classfile_instructions',
    ledger: 'build/java-classfile-instructions-results.json', timeout: 40},
  {name: 'class-file debug', units: classFileDebugUnits, unitCommand: classFileDebugUnitCommand,
    runnerCommand: classFileDebugRunnerCommand, stepId: 'java_classfile_debug',
    ledger: 'build/java-classfile-debug-results.json', timeout: 40},
  {name: 'class-file declarations', units: classFileDeclarationsUnits, unitCommand: classFileDeclarationsUnitCommand,
    runnerCommand: classFileDeclarationsRunnerCommand, stepId: 'java_classfile_declarations',
    ledger: 'build/java-classfile-declarations-results.json', timeout: 40},
  {name: 'class-file structural', units: classFileStructuralUnits, unitCommand: classFileStructuralUnitCommand,
    runnerCommand: classFileStructuralRunnerCommand, stepId: 'java_classfile_structural',
    ledger: 'build/java-classfile-structural-results.json', timeout: 40},
  {name: 'public class-file verifier', units: classFileVerifierUnits, unitCommand: classFileVerifierUnitCommand,
    runnerCommand: classFileVerifierRunnerCommand, stepId: 'java_classfile_verifier',
    ledger: 'build/java-classfile-verifier-results.json', timeout: 40},
  {name: 'public class-file parser', units: classFileParserUnits, unitCommand: classFileParserUnitCommand,
    runnerCommand: classFileParserRunnerCommand, stepId: 'java_classfile_parser',
    ledger: 'build/java-classfile-parser-results.json', timeout: 40},
  {name: 'public class-file sealing', units: classFileSealingUnits, unitCommand: classFileSealingUnitCommand,
    runnerCommand: classFileSealingRunnerCommand, stepId: 'java_classfile_sealing',
    ledger: 'build/java-classfile-sealing-results.json', timeout: 40},
  {name: 'execution and memory', units: executionMemoryUnits, unitCommand: executionMemoryUnitCommand,
    runnerCommand: executionMemoryRunnerCommand, stepId: 'java_execution_memory',
    ledger: 'build/java-execution-memory-results.json', timeout: 40},
  {name: 'thread lifecycle', units: threadLifecycleUnits, unitCommand: threadLifecycleUnitCommand,
    runnerCommand: threadLifecycleRunnerCommand, stepId: 'java_thread_lifecycle',
    ledger: 'build/java-thread-lifecycle-results.json', timeout: 40},
  {name: 'concurrent libraries', units: concurrentLibrariesUnits, unitCommand: concurrentLibrariesUnitCommand,
    runnerCommand: concurrentLibrariesRunnerCommand, stepId: 'java_concurrent_libraries',
    ledger: 'build/java-concurrent-libraries-results.json', timeout: 40},
  {name: 'reference lifecycle', units: referenceLifecycleUnits, unitCommand: referenceLifecycleUnitCommand,
    runnerCommand: referenceLifecycleRunnerCommand, stepId: 'java_reference_lifecycle',
    ledger: 'build/java-reference-lifecycle-results.json', timeout: 40},
];
const packageScripts = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).scripts;
for (const [name, command] of [['ci:classfile-api:test', classFileApiUnitCommand], ['ci:classfile-api', classFileApiRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7a gate command.`);
}
for (const [name, command] of [['ci:classfile-controlflow:test', classFileControlFlowUnitCommand], ['ci:classfile-controlflow', classFileControlFlowRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7b gate command.`);
}
for (const [name, command] of [['ci:classfile-extended:test', classFileExtendedUnitCommand], ['ci:classfile-extended', classFileExtendedRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7c gate command.`);
}
for (const [name, command] of [['ci:classfile-hierarchy:test', classFileHierarchyUnitCommand], ['ci:classfile-hierarchy', classFileHierarchyRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact initial C7d gate command.`);
}
for (const [name, command] of [['ci:classfile-instructions:test', classFileInstructionsUnitCommand], ['ci:classfile-instructions', classFileInstructionsRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7d2 gate command.`);
}
if (packageScripts['ci:partial-multianewarray:test'] !== partialMultianewarrayUnitCommand)
  throw new Error('Partial multidimensional allocation must retain its exact native/guest regression command.');
for (const [name, command] of [['ci:classfile-debug:test', classFileDebugUnitCommand], ['ci:classfile-debug', classFileDebugRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7d3 gate command.`);
}
for (const [name, command] of [['ci:classfile-declarations:test', classFileDeclarationsUnitCommand], ['ci:classfile-declarations', classFileDeclarationsRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7d4 gate command.`);
}
for (const [name, command] of [['ci:classfile-structural:test', classFileStructuralUnitCommand], ['ci:classfile-structural', classFileStructuralRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7d5 gate command.`);
}
for (const [name, command] of [['ci:classfile-verifier:test', classFileVerifierUnitCommand], ['ci:classfile-verifier', classFileVerifierRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7e1 public-library gate command.`);
}
for (const [name, command] of [['ci:classfile-parser:test', classFileParserUnitCommand], ['ci:classfile-parser', classFileParserRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7e2 public-library gate command.`);
}
for (const [name, command] of [['ci:classfile-sealing:test', classFileSealingUnitCommand], ['ci:classfile-sealing', classFileSealingRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact C7e3 public-library gate command.`);
}
for (const [name, command] of [['ci:execution-memory:test', executionMemoryUnitCommand], ['ci:execution-memory', executionMemoryRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact D1 execution gate command.`);
}
for (const [name, command] of [['ci:thread-lifecycle:test', threadLifecycleUnitCommand], ['ci:thread-lifecycle', threadLifecycleRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact D2 thread lifecycle gate command.`);
}
for (const [name, command] of [['ci:concurrent-libraries:test', concurrentLibrariesUnitCommand], ['ci:concurrent-libraries', concurrentLibrariesRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact D3 concurrent libraries gate command.`);
}
for (const [name, command] of [['ci:reference-lifecycle:test', referenceLifecycleUnitCommand], ['ci:reference-lifecycle', referenceLifecycleRunnerCommand]]) {
  if (packageScripts[name] !== command) throw new Error(`Package script ${name} must retain the exact D4 reference lifecycle gate command.`);
}
for (const [name, command] of [
  ['ci:java-initialization:test', initializationUnitCommand],
  ['ci:bytecode-verification:test', verificationUnitCommand],
  ['ci:bytecode-verification', verificationRunnerCommand],
  ['ci:class-derivation:test', derivationUnitCommand],
  ['ci:class-derivation', derivationRunnerCommand],
  ['ci:loading-constraints:test', loadingConstraintUnitCommand],
  ['ci:loading-constraints', loadingConstraintRunnerCommand],
  ['ci:member-resolution:test', memberResolutionUnitCommand],
  ['ci:member-resolution', memberResolutionRunnerCommand],
  ['ci:member-access:test', memberAccessUnitCommand],
  ['ci:member-access', memberAccessRunnerCommand],
  ['ci:invocation-evolution:test', invocationEvolutionUnitCommand],
  ['ci:invocation-evolution', invocationEvolutionRunnerCommand],
  ['ci:core-semantics:test', coreSemanticsUnitCommand],
  ['ci:core-semantics', coreSemanticsRunnerCommand],
  ['ci:record-semantics:test', recordSemanticsUnitCommand],
  ['ci:record-semantics', recordSemanticsRunnerCommand],
  ['ci:sealed-semantics:test', sealedSemanticsUnitCommand],
  ['ci:sealed-semantics', sealedSemanticsRunnerCommand],
  ['ci:final-language:test', finalLanguageUnitCommand],
  ['ci:final-language', finalLanguageRunnerCommand],
  ['ci:final-language-retained', finalLanguageRetainedRunnerCommand],
  ['ci:methodhandle-core:test', methodHandleCoreUnitCommand],
  ['ci:methodhandle-core', methodHandleCoreRunnerCommand],
  ['ci:methodhandle-collection:test', methodHandleCollectionUnitCommand],
  ['ci:methodhandle-collection', methodHandleCollectionRunnerCommand],
  ['ci:varhandle-execution:test', varHandleUnitCommand],
  ['ci:varhandle-execution', varHandleRunnerCommand],
  ['ci:bootstrap-linkage:test', bootstrapUnitCommand],
  ['ci:bootstrap-linkage', bootstrapRunnerCommand],
  ['ci:hidden-class:test', hiddenClassUnitCommand],
  ['ci:hidden-class', hiddenClassRunnerCommand],
  ['ci:nominal-constant:test', nominalConstantUnitCommand],
  ['ci:nominal-constant', nominalConstantRunnerCommand],
]) {
  if (packageScripts[name] !== command) {
    throw new Error(`${name} must retain the complete compatibility command: ${command}`);
  }
}

function smokeScript(language, suffix, compileSeconds = 300) {
  const prefix = `${language}_${suffix}`.toUpperCase();
  return `#!/usr/bin/env bash
set -euo pipefail
compile_timeout="\${${prefix}_COMPILE_TIMEOUT_SECONDS:-${compileSeconds}}"
run_timeout="\${${prefix}_RUN_TIMEOUT_SECONDS:-60}"
kill_after="\${${prefix}_KILL_AFTER_SECONDS:-30}"
timeout -k "\${kill_after}s" -s INT "\${compile_timeout}s" true
timeout -k "\${kill_after}s" -s INT "\${run_timeout}s" true
`;
}

function baseManifest() {
  const manifest = {
    schemaVersion: 1,
    shards: Array.from({ length: 8 }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      return {
        id: `compiler-${number}`,
        scripts: [
          `ci/kotlin_a${number}_smoke.sh`,
          `ci/kotlin_b${number}_smoke.sh`,
          `ci/scala_a${number}_smoke.sh`,
          `ci/scala_b${number}_smoke.sh`,
        ],
      };
    }),
  };
  manifest.shards[2].scripts.unshift('ci/jruby_smoke.sh');
  manifest.shards[5].scripts.unshift('ci/groovy_smoke.sh');
  manifest.shards[6].scripts.unshift('ci/clojure_smoke.sh');
  return manifest;
}

function writeCheckerFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-modern-workflow-'));
  const ciDir = path.join(root, 'ci');
  fs.mkdirSync(ciDir, { recursive: true });
  for (let index = 1; index <= 8; index += 1) {
    const number = String(index).padStart(2, '0');
    for (const language of ['kotlin', 'scala']) {
      for (const letter of ['a', 'b']) {
        const name = `${language}_${letter}${number}_smoke.sh`;
        const override = options.scriptOverrides?.[name];
        fs.writeFileSync(
          path.join(ciDir, name),
          override || smokeScript(language, `${letter}${number}`)
        );
      }
    }
  }
  for (const language of ['clojure', 'groovy', 'jruby']) {
    fs.writeFileSync(path.join(ciDir, `${language}_smoke.sh`), smokeScript(language, 'gate'));
  }
  for (const [name, contents] of Object.entries(options.extraScripts || {})) {
    fs.writeFileSync(path.join(ciDir, name), contents);
  }

  const workflowPath = path.join(root, 'modern-java.yml');
  const manifestPath = path.join(root, 'modern_java_smoke_shards.json');
  const compilerLockPath = path.join(root, 'modern_java_compiler_inputs.lock.json');
  const compilerInputToolFixturePath = path.join(root, 'prepare_modern_java_compiler_inputs.mjs');
  fs.writeFileSync(workflowPath, options.workflow || realWorkflow);
  fs.writeFileSync(manifestPath, `${JSON.stringify(options.manifest || baseManifest(), null, 2)}\n`);
  fs.writeFileSync(
    compilerLockPath,
    `${JSON.stringify(options.compilerLock || realCompilerLock, null, 2)}\n`
  );
  fs.writeFileSync(
    compilerInputToolFixturePath,
    options.compilerInputTool || realCompilerInputTool
  );
  return {
    root,
    ciDir,
    workflowPath,
    manifestPath,
    compilerLockPath,
    compilerInputToolFixturePath,
  };
}

function runChecker(options = {}) {
  const fixture = writeCheckerFixture(options);
  const result = spawnSync(process.execPath, [checkerPath], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MODERN_JAVA_WORKFLOW_CI_DIR: fixture.ciDir,
      MODERN_JAVA_WORKFLOW_PATH: fixture.workflowPath,
      MODERN_JAVA_WORKFLOW_MANIFEST_PATH: fixture.manifestPath,
      MODERN_JAVA_WORKFLOW_COMPILER_LOCK_PATH: fixture.compilerLockPath,
      MODERN_JAVA_WORKFLOW_COMPILER_INPUT_TOOL_PATH: fixture.compilerInputToolFixturePath,
    },
  });
  fs.rmSync(fixture.root, { recursive: true, force: true });
  return result;
}

function expectCheckerFailure(label, options, expectedMessage) {
  const result = runChecker(options);
  if (result.status === 0 || !result.stderr.includes(expectedMessage)) {
    throw new Error(
      `${label} should fail with ${JSON.stringify(expectedMessage)}:\n${result.stdout}\n${result.stderr}`
    );
  }
}

function replaceRequired(text, before, after) {
  if (!text.includes(before)) {
    throw new Error(`Test fixture token not found: ${before}`);
  }
  return text.replace(before, after);
}

function swapAdjacentSteps(workflow, firstName, secondName) {
  const firstStart = workflow.indexOf(`      - name: ${firstName}\n`);
  const secondStart = workflow.indexOf(`      - name: ${secondName}\n`, firstStart + 1);
  if (firstStart < 0 || secondStart < 0) {
    throw new Error(`Unable to find steps to swap: ${firstName}, ${secondName}`);
  }
  const nextStart = workflow.indexOf('\n      - name:', secondStart + 1);
  const secondEnd = nextStart < 0 ? workflow.length : nextStart + 1;
  const firstBlock = workflow.slice(firstStart, secondStart);
  const secondBlock = workflow.slice(secondStart, secondEnd);
  return workflow.slice(0, firstStart) + secondBlock + firstBlock + workflow.slice(secondEnd);
}

const completeResult = runChecker();
if (completeResult.status !== 0) {
  throw new Error(`Complete sharded workflow should pass:\n${completeResult.stderr}`);
}

for (const name of [
  'Check Java compatibility baseline tooling',
  'Check phase A inventory and evidence contracts',
  'Build Java compatibility browser runtime',
  'Install Java compatibility Chromium',
  'Prepare pinned Java compatibility toolchains',
  'Verify complete phase A requirements inventory',
  'Upload phase A requirements inventory',
  'Run genuine Java 21 and 25 seed fixtures',
  'Run final Java 25 launcher compatibility',
  'Check main exit status contracts',
  'Run Java uncaught-exception exit compatibility',
  'Upload Java uncaught-exception exit ledger',
  'Check class-file version admission',
  'Run Java class-file version compatibility',
  'Upload class-file admission ledger',
  'Verify current-commit phase A execution evidence',
  'Check phase B initialization contracts',
  'Run Java initialization compatibility',
  'Upload Java initialization ledger',
  'Check phase B structural contracts',
  'Run Java class-file structural compatibility',
  'Upload Java class-file structural ledger',
  'Check phase B bytecode verification contracts',
  'Run Java bytecode verification compatibility',
  'Upload Java bytecode verification ledger',
  'Check phase B class derivation contracts',
  'Run Java class derivation compatibility',
  'Upload Java class derivation ledger',
  'Check phase B loading constraint contracts',
  'Run Java loading constraint compatibility',
  'Upload Java loading constraint ledger',
  'Check phase B member resolution contracts',
  'Run Java member resolution compatibility',
  'Upload Java member resolution ledger',
  'Check phase B member access contracts',
  'Run Java member access compatibility',
  'Upload Java member access ledger',
  'Check phase B invocation evolution contracts',
  'Run Java invocation evolution compatibility',
  'Upload Java invocation evolution ledger',
  'Check phase B core semantics contracts',
  'Run Java core semantics compatibility',
  'Upload Java core semantics ledger',
  'Check phase B record semantics contracts',
  'Run Java record semantics compatibility',
  'Upload Java record semantics ledger',
  'Check phase B sealed semantics contracts',
  'Run Java sealed semantics compatibility',
  'Upload Java sealed semantics ledger',
  'Check phase B final language contracts',
  'Run final Java language compatibility',
  'Upload final Java language ledger',
  'Run retained final Java language compatibility',
  'Upload retained final Java language ledger',
  'Check phase C method handle contracts',
  'Run Java method handle core compatibility',
  'Upload Java method handle core ledger',
  'Check phase C collection and control flow contracts',
  'Run Java method handle collection compatibility',
  'Upload Java method handle collection ledger',
  'Check phase C VarHandle execution contracts',
  'Run Java VarHandle execution compatibility',
  'Upload Java VarHandle execution ledger',
  'Check phase C user bootstrap contracts',
  'Run Java user bootstrap compatibility',
  'Upload Java user bootstrap ledger',
  'Check phase C hidden class contracts',
  'Run Java hidden class compatibility',
  'Upload Java hidden class ledger',
  'Check phase C nominal constant contracts',
  'Run Java nominal constant compatibility',
  'Upload Java nominal constant ledger',
  'Check phase C class-file structural contracts',
  'Run Java public class-file structural compatibility',
  'Upload Java public class-file structural ledger',
  'Check phase C public class-file verifier contracts',
  'Run Java public class-file verifier compatibility',
  'Upload Java public class-file verifier ledger',
  'Check phase C public class-file parser contracts',
  'Run Java public class-file parser compatibility',
  'Upload Java public class-file parser ledger',
  'Check phase C public class-file sealing contracts',
  'Run Java public class-file sealing compatibility',
  'Upload Java public class-file sealing ledger',
  'Check phase D execution and memory contracts',
  'Run Java execution and memory compatibility',
  'Upload Java execution and memory ledger',
  'Check phase D thread lifecycle contracts',
  'Run Java thread lifecycle compatibility',
  'Upload Java thread lifecycle ledger',
  'Check phase D concurrent libraries contracts',
  'Run Java concurrent libraries compatibility',
  'Upload Java concurrent libraries ledger',
  'Check phase D reference lifecycle contracts',
  'Run Java reference lifecycle compatibility',
  'Upload Java reference lifecycle ledger',
  'Check evolved switch ledger contract',
  'Run evolved enum and sealed switch compatibility',
  'Upload evolved switch compatibility ledger',
  'Upload Java compatibility baseline ledger',
]) {
  expectCheckerFailure(
    `missing ${name}`,
    { workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name} removed\n`) },
    `missing the "${name}" step`
  );
  expectCheckerFailure(
    `non-failing ${name}`,
    { workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        continue-on-error: true\n`) },
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const [original, replacement] of [
  ['run: node ci/run_java_compatibility.mjs --browser\n', 'run: node ci/run_java_compatibility.mjs --browser --release 21\n'],
  ['run: node ci/run_java_compatibility.mjs --browser\n', 'run: node ci/run_java_compatibility.mjs\n'],
  ['run: node ci/prepare_java_compatibility_toolchains.mjs\n', 'run: node ci/prepare_java_compatibility_toolchains.mjs || true\n'],
  ['run: node --test ci/plan_spec_source_index_test.mjs ci/check_java_se_api_census_test.mjs ci/java_se_contract_sources_test.mjs ci/check_plan_spec_obligations_test.mjs ci/check_phase_a_inventory_test.mjs ci/check_phase_a_evidence_test.mjs\n', 'run: echo contracts checked\n'],
  ['run: node ci/plan_spec_source_index.mjs --check && node ci/check_java_se_api_census.mjs && node ci/java_se_contract_sources.mjs && node ci/check_phase_a_inventory.mjs\n', 'run: echo inventory checked\n'],
  ["if: always() && steps.phase_a_inventory.outcome != 'skipped'", 'if: success()'],
  ['build/java-se-api-census/*.gz', 'build/missing-api-census/*.gz'],
  ['build/java-se-contract-sources/*.gz', 'build/missing-contract-sources/*.gz'],
  ['run: node ci/check_phase_a_evidence.mjs\n', 'run: node ci/check_phase_a_evidence.mjs || true\n'],
  [`run: ${initializationUnitCommand}\n`, 'run: node --test ci/java_initialization_contract_test.mjs\n'],
  [`run: ${initializationUnitCommand}\n`, 'run: node --test ci/class_initialization_test.cjs ci/java_initialization_contract_test.mjs\n'],
  ['run: node ci/run_java_compatibility.mjs --manifest ci/java_initialization_manifest.json --output build/java-initialization-results.json --browser\n', 'run: node ci/run_java_compatibility.mjs --manifest ci/java_initialization_manifest.json --output build/java-initialization-results.json\n'],
  ['run: node ci/run_java_compatibility.mjs --manifest ci/java_initialization_manifest.json --output build/java-initialization-results.json --browser\n', 'run: node ci/run_java_compatibility.mjs --manifest ci/java_initialization_manifest.json --output build/java-initialization-results.json --browser --release 21\n'],
  ['run: node ci/run_java_compatibility.mjs --manifest ci/java_initialization_manifest.json --output build/java-initialization-results.json --browser\n', 'run: node ci/run_java_compatibility.mjs --manifest ci/java_initialization_manifest.json --output build/java-initialization-results.json --browser || true\n'],
  ["if: always() && steps.java_initialization.outcome != 'skipped'", 'if: success()'],
  ['path: build/java-initialization-results.json', 'path: build/missing-initialization-ledger.json'],
  ['run: node --test ci/class_member_structure_test.cjs ci/class_attribute_structure_test.cjs ci/java_class_structure_contract_test.mjs\n', 'run: node --test ci/java_class_structure_contract_test.mjs\n'],
  ['run: node ci/java_class_structure_test.mjs --browser\n', 'run: node ci/java_class_structure_test.mjs\n'],
  ['run: node ci/java_class_structure_test.mjs --browser\n', 'run: node ci/java_class_structure_test.mjs --native-only\n'],
  ['run: node ci/java_class_structure_test.mjs --browser\n', 'run: node ci/java_class_structure_test.mjs --browser || true\n'],
  ["if: always() && steps.java_class_structure.outcome != 'skipped'", 'if: success()'],
  ['path: build/java-class-structure-results.json', 'path: build/missing-structure-ledger.json'],
  [`run: ${verificationRunnerCommand}\n`, 'run: node ci/java_bytecode_verification_test.mjs\n'],
  [`run: ${verificationRunnerCommand}\n`, 'run: node ci/java_bytecode_verification_test.mjs --native-only\n'],
  [`run: ${verificationRunnerCommand}\n`, `run: ${verificationRunnerCommand} --native-only\n`],
  [`run: ${verificationRunnerCommand}\n`, `run: ${verificationRunnerCommand} --release 21\n`],
  [`run: ${verificationRunnerCommand}\n`, `run: ${verificationRunnerCommand} --release 25\n`],
  [`run: ${verificationRunnerCommand}\n`, `run: ${verificationRunnerCommand} || true\n`],
  ["if: always() && steps.java_bytecode_verification.outcome != 'skipped'", 'if: success()'],
  ["if: always() && steps.java_bytecode_verification.outcome != 'skipped'", "if: always() && steps.java_bytecode_verification.outcome == 'success'"],
  ['id: java_bytecode_verification\n', 'id: missing_bytecode_verification\n'],
  ['path: build/java-bytecode-verification-results.json', 'path: build/missing-verification-ledger.json'],
  [`run: ${derivationRunnerCommand}\n`, 'run: node ci/java_class_derivation_test.mjs\n'],
  [`run: ${derivationRunnerCommand}\n`, 'run: node ci/java_class_derivation_test.mjs --native-only\n'],
  [`run: ${derivationRunnerCommand}\n`, `run: ${derivationRunnerCommand} --native-only\n`],
  [`run: ${derivationRunnerCommand}\n`, `run: ${derivationRunnerCommand} --release 21\n`],
  [`run: ${derivationRunnerCommand}\n`, `run: ${derivationRunnerCommand} --release 25\n`],
  [`run: ${derivationRunnerCommand}\n`, `run: ${derivationRunnerCommand} || true\n`],
  ["if: always() && steps.java_class_derivation.outcome != 'skipped'", 'if: success()'],
  ["if: always() && steps.java_class_derivation.outcome != 'skipped'", "if: always() && steps.java_class_derivation.outcome == 'success'"],
  ['id: java_class_derivation\n', 'id: missing_class_derivation\n'],
  ['path: build/java-class-derivation-results.json', 'path: build/missing-derivation-ledger.json'],
  [`run: ${loadingConstraintRunnerCommand}\n`, 'run: node ci/java_loading_constraints_test.mjs\n'],
  [`run: ${loadingConstraintRunnerCommand}\n`, 'run: node ci/java_loading_constraints_test.mjs --native-only\n'],
  [`run: ${loadingConstraintRunnerCommand}\n`, 'run: node ci/java_loading_constraints_test.mjs --node-only\n'],
  [`run: ${loadingConstraintRunnerCommand}\n`, `run: ${loadingConstraintRunnerCommand} --native-only\n`],
  [`run: ${loadingConstraintRunnerCommand}\n`, `run: ${loadingConstraintRunnerCommand} --release 21\n`],
  [`run: ${loadingConstraintRunnerCommand}\n`, `run: ${loadingConstraintRunnerCommand} --release 25\n`],
  [`run: ${loadingConstraintRunnerCommand}\n`, `run: ${loadingConstraintRunnerCommand} || true\n`],
  [`run: ${loadingConstraintUnitCommand}\n`, `run: ${loadingConstraintUnitCommand} || true\n`],
  ["if: always() && steps.java_loading_constraints.outcome != 'skipped'", 'if: success()'],
  ["if: always() && steps.java_loading_constraints.outcome != 'skipped'", "if: always() && steps.java_loading_constraints.outcome == 'success'"],
  ["if: always() && steps.java_loading_constraints.outcome != 'skipped'", 'if: false'],
  ['id: java_loading_constraints\n', 'id: missing_loading_constraints\n'],
  ['path: build/java-loading-constraints-results.json', 'path: build/missing-loading-constraints-ledger.json'],
  ['path: build/java-loading-constraints-results.json\n          archive: false',
    'path: build/java-loading-constraints-results.json\n          archive: true'],
  ['timeout-minutes: 130\n', 'timeout-minutes: 1300\n'],
  ['run: node ci/java25_main_test.mjs --browser\n', 'run: node ci/java25_main_test.mjs\n'],
  ['run: node ci/java25_main_test.mjs --browser\n', 'run: node ci/java25_main_test.mjs --browser || true\n'],
  ['timeout-minutes: 40\n', 'timeout-minutes: 4\n'],
  ['run: node ci/jvm_exit_status_test.cjs && node --test ci/java_uncaught_exit_contract_test.mjs\n', 'run: node ci/jvm_exit_status_test.cjs\n'],
  ['run: node ci/java_uncaught_exit_test.mjs --browser\n', 'run: node ci/java_uncaught_exit_test.mjs\n'],
  ['run: node ci/java_uncaught_exit_test.mjs --browser\n', 'run: node ci/java_uncaught_exit_test.mjs --browser --release 21\n'],
  ['run: node ci/java_uncaught_exit_test.mjs --browser\n', 'run: node ci/java_uncaught_exit_test.mjs --browser || true\n'],
  ['timeout-minutes: 60\n', 'timeout-minutes: 6\n'],
  ["if: always() && steps.uncaught_exit.outcome != 'skipped'", 'if: success()'],
  ['path: build/java-uncaught-exit-results.json', 'path: build/missing-uncaught-exit-ledger.json'],
  ['run: node ci/class_file_version_test.cjs && node --test ci/java_class_version_test_test.mjs\n', 'run: node ci/class_file_version_test.cjs\n'],
  ['run: node ci/java_class_version_test.mjs --browser\n', 'run: node ci/java_class_version_test.mjs --native-only\n'],
  ['run: node ci/java_class_version_test.mjs --browser\n', 'run: node ci/java_class_version_test.mjs\n'],
  ['timeout-minutes: 50\n', 'timeout-minutes: 5\n'],
  ["if: always() && steps.class_version_admission.outcome != 'skipped'", 'if: success()'],
  ['path: build/java-class-version-results.json', 'path: build/missing-class-version-ledger.json'],
  ['run: node --test ci/java_pattern_evolution_contract_test.mjs\n', 'run: echo evolved switch contract checked\n'],
  ['run: node ci/java_pattern_evolution_test.mjs --browser\n', 'run: node ci/java_pattern_evolution_test.mjs\n'],
  ['run: node ci/java_pattern_evolution_test.mjs --browser\n', 'run: node ci/java_pattern_evolution_test.mjs --browser || true\n'],
  ['timeout-minutes: 45\n', 'timeout-minutes: 4\n'],
  ["if: always() && steps.pattern_evolution.outcome != 'skipped'", 'if: success()'],
  ['path: build/java-pattern-evolution-results.json', 'path: build/missing-evolved-switch-ledger.json'],
  ["if: always() && steps.java_compatibility.outcome != 'skipped'", 'if: success()'],
  ['path: build/java-compatibility-results.json', 'path: build/missing-java-ledger.json'],
  ['retention-days: 7', 'retention-days: 1'],
]) {
  expectCheckerFailure(
    `changed Java compatibility baseline contract: ${original.trim()}`,
    { workflow: replaceRequired(realWorkflow, original, replacement) },
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const omitted of verificationUnits) {
  expectCheckerFailure(
    `bytecode verification contracts omit ${omitted}`,
    { workflow: replaceRequired(realWorkflow, `run: ${verificationUnitCommand}\n`,
      `run: node --test ${verificationUnits.filter(filename => filename !== omitted).join(' ')}\n`) },
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const omitted of derivationUnits) {
  expectCheckerFailure(
    `class derivation contracts omit ${omitted}`,
    { workflow: replaceRequired(realWorkflow, `run: ${derivationUnitCommand}\n`,
      `run: node --test ${derivationUnits.filter(filename => filename !== omitted).join(' ')}\n`) },
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const omitted of loadingConstraintUnits) {
  expectCheckerFailure(
    `loading constraint contracts omit ${omitted}`,
    { workflow: replaceRequired(realWorkflow, `run: ${loadingConstraintUnitCommand}\n`,
      `run: node --test ${loadingConstraintUnits.filter(filename => filename !== omitted).join(' ')}\n`) },
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const gate of memberGates) {
  for (const omitted of gate.units) {
    expectCheckerFailure(
      `${gate.name} contracts omit ${omitted}`,
      {workflow: replaceRequired(realWorkflow, `run: ${gate.unitCommand}\n`,
        `run: node --test ${gate.units.filter(filename => filename !== omitted).join(' ')}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
  const uploadCondition = `if: always() && steps.${gate.stepId}.outcome != 'skipped'`;
  for (const [original, replacement] of [
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand.replace(' --browser', '')}\n`],
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand.replace(' --browser', ' --node-only')}\n`],
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand.replace(' --browser', ' --native-only')}\n`],
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand} --native-only\n`],
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand} --release 21\n`],
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand} --release 25\n`],
    [`run: ${gate.runnerCommand}\n`, `run: ${gate.runnerCommand} || true\n`],
    ...(gate.unitCommand ? [[`run: ${gate.unitCommand}\n`, `run: ${gate.unitCommand} || true\n`]] : []),
    [`id: ${gate.stepId}\n`, `id: missing_${gate.stepId}\n`],
    [`id: ${gate.stepId}\n        timeout-minutes: ${gate.timeout}\n`,
      `id: ${gate.stepId}\n        timeout-minutes: 1\n`],
    [`id: ${gate.stepId}\n        timeout-minutes: ${gate.timeout}\n`,
      `id: ${gate.stepId}\n        timeout-minutes: 1000\n`],
    [uploadCondition, 'if: success()'],
    [uploadCondition, `if: always() && steps.${gate.stepId}.outcome == 'success'`],
    [uploadCondition, 'if: false'],
    [`path: ${gate.ledger}`, `path: build/missing-${gate.stepId}-ledger.json`],
    [`path: ${gate.ledger}\n          archive: false`, `path: ${gate.ledger}\n          archive: true`],
    [`path: ${gate.ledger}\n          archive: false\n          if-no-files-found: error`,
      `path: ${gate.ledger}\n          archive: false\n          if-no-files-found: warn`],
  ]) {
    expectCheckerFailure(
      `changed ${gate.name} contract: ${original.trim()}`,
      {workflow: replaceRequired(realWorkflow, original, replacement)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
}

for (const command of [finalLanguageRunnerCommand, finalLanguageRetainedRunnerCommand]) {
  for (const replacement of [
    'echo final language checked', command + ' --case selected', command + ' --group final-patterns',
    command + ' --fixture selected', command + ' --guest node', command + ' --skip-native',
    command + ' --allow-oracle-waiver', command + '; exit 0', command + ' | tee final-language.log',
    'DOPPIO_VERIFY_SOURCE=1 ' + command,
  ]) {
    expectCheckerFailure(
      `filtered or swallowed final language runner: ${replacement}`,
      {workflow: replaceRequired(realWorkflow, `run: ${command}\n`, `run: ${replacement}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
}

for (const name of ['Check phase B final language contracts', 'Run final Java language compatibility',
  'Upload final Java language ledger', 'Run retained final Java language compatibility', 'Upload retained final Java language ledger']) {
  for (const field of ['if: false', 'continue-on-error: true', 'continue-on-error: false', 'shell: bash {0}', 'working-directory: ignored']) {
    expectCheckerFailure(
      `${name} gains noncanonical scheduling field ${field}`,
      {workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        ${field}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
  const start = realWorkflow.indexOf(`      - name: ${name}\n`);
  const end = realWorkflow.indexOf('\n      - name:', start + 1) + 1;
  if (start < 0 || end <= start) throw new Error('Missing bounded final language step fixture: ' + name);
  const block = realWorkflow.slice(start, end);
  expectCheckerFailure(
    `duplicate final language step ${name}`,
    {workflow: replaceRequired(realWorkflow, block, block + block)},
    `contain the ${name} step exactly once`
  );
  if (name === 'Check phase B final language contracts' || name.startsWith('Run ')) {
    expectCheckerFailure(
      `renamed duplicate final language command ${name}`,
      {workflow: replaceRequired(realWorkflow, block, block + block.replace(`- name: ${name}\n`, '- name: Duplicate final language command\n'))},
      'execute final language command exactly once'
    );
  }
}

for (const replacement of ['timeout-minutes: 0', 'timeout-minutes: 1000', 'timeout-minutes: "3"',
  'timeout-minutes: ${{ 3 }}', 'timeout-minutes: 3\n        timeout-minutes: 3']) {
  expectCheckerFailure(
    `unbounded or ambiguous final language contract timeout: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, 'Check phase B final language contracts\n        timeout-minutes: 3\n',
      `Check phase B final language contracts\n        ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const [original, replacement] of [
  ["if: always() && steps.java_final_language.outcome != 'skipped'", "if: always() && steps.java_final_language_retained.outcome != 'skipped'"],
  ["if: always() && steps.java_final_language_retained.outcome != 'skipped'", "if: always() && steps.java_final_language.outcome != 'skipped'"],
  ['path: build/java-final-language-results.json', 'path: build/java-final-language-retained-results.json'],
  ['path: build/java-final-language-retained-results.json', 'path: build/java-final-language-results.json'],
]) {
  expectCheckerFailure(
    `cross-wired final language ledger: ${original}`,
    {workflow: replaceRequired(realWorkflow, original, replacement)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const replacement of [
  'echo method handle compatibility checked',
  methodHandleCoreRunnerCommand + ' --case selected',
  methodHandleCoreRunnerCommand + ' --group adaptation',
  methodHandleCoreRunnerCommand + ' --fixture selected',
  methodHandleCoreRunnerCommand + ' --guest node',
  methodHandleCoreRunnerCommand + ' --skip-native',
  methodHandleCoreRunnerCommand + ' --allow-oracle-waiver',
  methodHandleCoreRunnerCommand + '; exit 0',
  methodHandleCoreRunnerCommand + ' | tee methodhandle-core.log',
  'DOPPIO_VERIFY_SOURCE=1 ' + methodHandleCoreRunnerCommand,
]) {
  expectCheckerFailure(
    `filtered or swallowed method handle core runner: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, `run: ${methodHandleCoreRunnerCommand}\n`, `run: ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const name of ['Check phase C method handle contracts', 'Run Java method handle core compatibility',
  'Upload Java method handle core ledger']) {
  for (const field of ['if: false', 'continue-on-error: true', 'continue-on-error: false',
    'shell: bash {0}', 'working-directory: ignored']) {
    expectCheckerFailure(
      `${name} gains noncanonical scheduling field ${field}`,
      {workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        ${field}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
  const start = realWorkflow.indexOf(`      - name: ${name}\n`);
  const end = realWorkflow.indexOf('\n      - name:', start + 1) + 1;
  if (start < 0 || end <= start) throw new Error('Missing bounded method handle core step fixture: ' + name);
  const block = realWorkflow.slice(start, end);
  expectCheckerFailure(
    `duplicate method handle core step ${name}`,
    {workflow: replaceRequired(realWorkflow, block, block + block)},
    `contain the ${name} step exactly once`
  );
  if (name !== 'Upload Java method handle core ledger') {
    expectCheckerFailure(
      `renamed duplicate method handle core command ${name}`,
      {workflow: replaceRequired(realWorkflow, block,
        block + block.replace(`- name: ${name}\n`, '- name: Duplicate method handle core command\n'))},
      'execute method handle core command exactly once'
    );
  }
}

for (const replacement of ['timeout-minutes: 0', 'timeout-minutes: 1000', 'timeout-minutes: "3"',
  'timeout-minutes: ${{ 3 }}', 'timeout-minutes: 3\n        timeout-minutes: 3']) {
  expectCheckerFailure(
    `unbounded or ambiguous method handle core contract timeout: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, 'Check phase C method handle contracts\n        timeout-minutes: 3\n',
      `Check phase C method handle contracts\n        ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const [original, replacement] of [
  ["if: always() && steps.java_methodhandle_core.outcome != 'skipped'",
    "if: always() && steps.java_final_language_retained.outcome != 'skipped'"],
  ['path: build/java-methodhandle-core-results.json', 'path: build/java-final-language-retained-results.json'],
  ['path: build/java-methodhandle-core-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 7',
    'path: build/java-methodhandle-core-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 0'],
]) {
  expectCheckerFailure(
    `cross-wired or discarded method handle core ledger: ${original}`,
    {workflow: replaceRequired(realWorkflow, original, replacement)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const replacement of [
  'echo method handle compatibility checked',
  methodHandleCollectionRunnerCommand + ' --case selected',
  methodHandleCollectionRunnerCommand + ' --group arrays',
  methodHandleCollectionRunnerCommand + ' --fixture selected',
  methodHandleCollectionRunnerCommand + ' --guest node',
  methodHandleCollectionRunnerCommand + ' --skip-native',
  methodHandleCollectionRunnerCommand + ' --allow-oracle-waiver',
  methodHandleCollectionRunnerCommand + '; exit 0',
  methodHandleCollectionRunnerCommand + ' | tee methodhandle-collection.log',
  'DOPPIO_VERIFY_SOURCE=1 ' + methodHandleCollectionRunnerCommand,
]) {
  expectCheckerFailure(
    `filtered or swallowed method handle collection runner: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, `run: ${methodHandleCollectionRunnerCommand}\n`, `run: ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const name of ['Check phase C collection and control flow contracts', 'Run Java method handle collection compatibility',
  'Upload Java method handle collection ledger']) {
  for (const field of ['if: false', 'continue-on-error: true', 'continue-on-error: false',
    'shell: bash {0}', 'working-directory: ignored']) {
    expectCheckerFailure(
      `${name} gains noncanonical scheduling field ${field}`,
      {workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        ${field}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
  const start = realWorkflow.indexOf(`      - name: ${name}\n`);
  const end = realWorkflow.indexOf('\n      - name:', start + 1) + 1;
  if (start < 0 || end <= start) throw new Error('Missing bounded method handle collection step fixture: ' + name);
  const block = realWorkflow.slice(start, end);
  expectCheckerFailure(
    `duplicate method handle collection step ${name}`,
    {workflow: replaceRequired(realWorkflow, block, block + block)},
    `contain the ${name} step exactly once`
  );
  if (name !== 'Upload Java method handle collection ledger') {
    expectCheckerFailure(
      `renamed duplicate method handle collection command ${name}`,
      {workflow: replaceRequired(realWorkflow, block,
        block + block.replace(`- name: ${name}\n`, '- name: Duplicate method handle collection command\n'))},
      'execute method handle collection command exactly once'
    );
  }
}

for (const replacement of ['timeout-minutes: 0', 'timeout-minutes: 1000', 'timeout-minutes: "3"',
  'timeout-minutes: ${{ 3 }}', 'timeout-minutes: 3\n        timeout-minutes: 3']) {
  expectCheckerFailure(
    `unbounded or ambiguous method handle collection contract timeout: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, 'Check phase C collection and control flow contracts\n        timeout-minutes: 3\n',
      `Check phase C collection and control flow contracts\n        ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const [original, replacement] of [
  ["if: always() && steps.java_methodhandle_collection.outcome != 'skipped'",
    "if: always() && steps.java_final_language_retained.outcome != 'skipped'"],
  ['path: build/java-methodhandle-collection-results.json', 'path: build/java-final-language-retained-results.json'],
  ['path: build/java-methodhandle-collection-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 7',
    'path: build/java-methodhandle-collection-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 0'],
]) {
  expectCheckerFailure(
    `cross-wired or discarded method handle collection ledger: ${original}`,
    {workflow: replaceRequired(realWorkflow, original, replacement)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const replacement of [
  'echo VarHandle execution checked',
  varHandleRunnerCommand.replace(' --browser', ' --diagnostic'),
  varHandleRunnerCommand + ' --case selected',
  varHandleRunnerCommand + ' --group fields',
  varHandleRunnerCommand + ' --fixture selected',
  varHandleRunnerCommand + ' --host node',
  varHandleRunnerCommand + ' --guest node',
  varHandleRunnerCommand + ' --skip-native',
  varHandleRunnerCommand + ' --allow-oracle-waiver',
  varHandleRunnerCommand + '; exit 0',
  varHandleRunnerCommand + ' | tee varhandle-execution.log',
  'DOPPIO_VERIFY_SOURCE=1 ' + varHandleRunnerCommand,
]) {
  expectCheckerFailure(
    `filtered, diagnostic or swallowed VarHandle execution runner: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, `run: ${varHandleRunnerCommand}\n`, `run: ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const replacement of [
  'node --test --test-name-pattern=selected ci/java_methodhandle_varhandle_contract_test.mjs',
  varHandleUnitCommand + ' --test-name-pattern=selected',
  'DOPPIO_VERIFY_SOURCE=1 ' + varHandleUnitCommand,
  varHandleUnitCommand + '; exit 0',
  'echo VarHandle contracts checked',
]) {
  expectCheckerFailure(
    `filtered or replaced VarHandle execution contracts: ${replacement}`,
    {workflow: replaceRequired(realWorkflow, `run: ${varHandleUnitCommand}\n`, `run: ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const name of ['Check phase C VarHandle execution contracts', 'Run Java VarHandle execution compatibility',
  'Upload Java VarHandle execution ledger']) {
  for (const field of ['if: false', '"if": false', 'continue-on-error: true', 'continue-on-error: false',
    'shell: bash {0}', 'working-directory: ignored', 'env: {DOPPIO_VERIFY_SOURCE: 1}']) {
    expectCheckerFailure(
      `${name} gains noncanonical scheduling or context field ${field}`,
      {workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        ${field}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
  const start = realWorkflow.indexOf(`      - name: ${name}\n`);
  const end = realWorkflow.indexOf('\n      - name:', start + 1) + 1;
  if (start < 0 || end <= start) throw new Error('Missing bounded VarHandle execution step fixture: ' + name);
  const block = realWorkflow.slice(start, end);
  expectCheckerFailure(
    `duplicate VarHandle execution step ${name}`,
    {workflow: replaceRequired(realWorkflow, block, block + block)},
    `contain the ${name} step exactly once`
  );
  if (name !== 'Upload Java VarHandle execution ledger') {
    expectCheckerFailure(
      `renamed duplicate VarHandle execution command ${name}`,
      {workflow: replaceRequired(realWorkflow, block,
        block + block.replace(`- name: ${name}\n`, '- name: Duplicate VarHandle execution command\n'))},
      'execute VarHandle execution command exactly once'
    );
  }
}

for (const [name, minutes] of [['Check phase C VarHandle execution contracts', 3],
  ['Run Java VarHandle execution compatibility', 40]]) {
  const command = name === 'Check phase C VarHandle execution contracts' ? varHandleUnitCommand : varHandleRunnerCommand;
  for (const replacement of ['timeout-minutes: 0', 'timeout-minutes: 1000', `timeout-minutes: "${minutes}"`,
    `timeout-minutes: \${{ ${minutes} }}`, `timeout-minutes: ${minutes}\n        timeout-minutes: ${minutes}`,
    `"timeout-minutes": ${minutes}`]) {
    expectCheckerFailure(
      `unbounded or ambiguous VarHandle execution timeout: ${name}: ${replacement}`,
      {workflow: replaceRequired(realWorkflow, `timeout-minutes: ${minutes}\n        run: ${command}\n`,
        `${replacement}\n        run: ${command}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
}

for (const [original, replacement] of [
  ["if: always() && steps.java_methodhandle_varhandle.outcome != 'skipped'",
    "if: always() && steps.java_methodhandle_collection.outcome != 'skipped'"],
  ["if: always() && steps.java_methodhandle_varhandle.outcome != 'skipped'",
    "if: always() && steps.java_methodhandle_core.outcome != 'skipped'"],
  ['path: build/java-methodhandle-varhandle-results.json', 'path: build/java-methodhandle-collection-results.json'],
  ['path: build/java-methodhandle-varhandle-results.json', 'path: build/java-methodhandle-core-results.json'],
  ['path: build/java-methodhandle-varhandle-results.json', 'path: build/java-methodhandle-varhandle-native-only-results.json'],
  ['path: build/java-methodhandle-varhandle-results.json', 'path: build/java-methodhandle-varhandle-diagnostic-results.json'],
  ['path: build/java-methodhandle-collection-results.json', 'path: build/java-methodhandle-varhandle-results.json'],
  ['path: build/java-methodhandle-core-results.json', 'path: build/java-methodhandle-varhandle-results.json'],
  ['path: build/java-methodhandle-varhandle-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 7',
    'path: build/java-methodhandle-varhandle-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 0'],
  ["if: always() && steps.java_methodhandle_varhandle.outcome != 'skipped'\n        uses: actions/upload-artifact@v7",
    "if: always() && steps.java_methodhandle_varhandle.outcome != 'skipped'\n        uses: actions/upload-artifact@v6"],
]) {
  expectCheckerFailure(
    `cross-wired, diagnostic or discarded VarHandle execution ledger: ${original}`,
    {workflow: replaceRequired(realWorkflow, original, replacement)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const gate of [
  {name: 'user bootstrap', contractName: 'Check phase C user bootstrap contracts', runName: 'Run Java user bootstrap compatibility',
    uploadName: 'Upload Java user bootstrap ledger', unitCommand: bootstrapUnitCommand, runnerCommand: bootstrapRunnerCommand,
    stepId: 'java_methodhandle_bootstrap', ledgerBase: 'java-methodhandle-bootstrap'},
  {name: 'hidden class', contractName: 'Check phase C hidden class contracts', runName: 'Run Java hidden class compatibility',
    uploadName: 'Upload Java hidden class ledger', unitCommand: hiddenClassUnitCommand, runnerCommand: hiddenClassRunnerCommand,
    stepId: 'java_methodhandle_hidden_class', ledgerBase: 'java-methodhandle-hidden-class'},
  {name: 'nominal constant', contractName: 'Check phase C nominal constant contracts', runName: 'Run Java nominal constant compatibility',
    uploadName: 'Upload Java nominal constant ledger', unitCommand: nominalConstantUnitCommand, runnerCommand: nominalConstantRunnerCommand,
    stepId: 'java_methodhandle_nominal_constant', ledgerBase: 'java-methodhandle-nominal-constant'},
  {name: 'public class-file API', contractName: 'Check phase C public class-file API contracts', runName: 'Run Java public class-file API compatibility',
    uploadName: 'Upload Java public class-file API ledger', unitCommand: classFileApiUnitCommand, runnerCommand: classFileApiRunnerCommand,
    stepId: 'java_classfile_api', ledgerBase: 'java-classfile-api'},
  {name: 'class-file control-flow', contractName: 'Check phase C class-file control-flow contracts', runName: 'Run Java class-file control-flow compatibility',
    uploadName: 'Upload Java class-file control-flow ledger', unitCommand: classFileControlFlowUnitCommand, runnerCommand: classFileControlFlowRunnerCommand,
    stepId: 'java_classfile_controlflow', ledgerBase: 'java-classfile-controlflow'},
  {name: 'class-file extended', contractName: 'Check phase C class-file extended contracts', runName: 'Run Java class-file extended compatibility',
    uploadName: 'Upload Java class-file extended ledger', unitCommand: classFileExtendedUnitCommand, runnerCommand: classFileExtendedRunnerCommand,
    stepId: 'java_classfile_extended', ledgerBase: 'java-classfile-extended'},
  {name: 'class-file hierarchy', contractName: 'Check phase C class-file hierarchy contracts', runName: 'Run Java class-file hierarchy compatibility',
    uploadName: 'Upload Java class-file hierarchy ledger', unitCommand: classFileHierarchyUnitCommand, runnerCommand: classFileHierarchyRunnerCommand,
    stepId: 'java_classfile_hierarchy', ledgerBase: 'java-classfile-hierarchy'},
  {name: 'class-file instructions', contractName: 'Check phase C class-file instructions contracts', runName: 'Run Java class-file instructions compatibility',
    uploadName: 'Upload Java class-file instructions ledger', unitCommand: classFileInstructionsUnitCommand, runnerCommand: classFileInstructionsRunnerCommand,
    stepId: 'java_classfile_instructions', ledgerBase: 'java-classfile-instructions'},
  {name: 'class-file debug', contractName: 'Check phase C class-file debug contracts', runName: 'Run Java class-file debug compatibility',
    uploadName: 'Upload Java class-file debug ledger', unitCommand: classFileDebugUnitCommand, runnerCommand: classFileDebugRunnerCommand,
    stepId: 'java_classfile_debug', ledgerBase: 'java-classfile-debug'},
  {name: 'class-file declarations', contractName: 'Check phase C class-file declarations contracts', runName: 'Run Java class-file declarations compatibility',
    uploadName: 'Upload Java class-file declarations ledger', unitCommand: classFileDeclarationsUnitCommand, runnerCommand: classFileDeclarationsRunnerCommand,
    stepId: 'java_classfile_declarations', ledgerBase: 'java-classfile-declarations', unitTimeout: 5},
  {name: 'class-file structural', contractName: 'Check phase C class-file structural contracts', runName: 'Run Java public class-file structural compatibility',
    uploadName: 'Upload Java public class-file structural ledger', unitCommand: classFileStructuralUnitCommand, runnerCommand: classFileStructuralRunnerCommand,
    stepId: 'java_classfile_structural', ledgerBase: 'java-classfile-structural', unitTimeout: 5},
  {name: 'public class-file verifier', contractName: 'Check phase C public class-file verifier contracts', runName: 'Run Java public class-file verifier compatibility',
    uploadName: 'Upload Java public class-file verifier ledger', unitCommand: classFileVerifierUnitCommand, runnerCommand: classFileVerifierRunnerCommand,
    stepId: 'java_classfile_verifier', ledgerBase: 'java-classfile-verifier', unitTimeout: 5},
  {name: 'public class-file parser', contractName: 'Check phase C public class-file parser contracts', runName: 'Run Java public class-file parser compatibility',
    uploadName: 'Upload Java public class-file parser ledger', unitCommand: classFileParserUnitCommand, runnerCommand: classFileParserRunnerCommand,
    stepId: 'java_classfile_parser', ledgerBase: 'java-classfile-parser', unitTimeout: 5},
  {name: 'public class-file sealing', contractName: 'Check phase C public class-file sealing contracts', runName: 'Run Java public class-file sealing compatibility',
    uploadName: 'Upload Java public class-file sealing ledger', unitCommand: classFileSealingUnitCommand, runnerCommand: classFileSealingRunnerCommand,
    stepId: 'java_classfile_sealing', ledgerBase: 'java-classfile-sealing', unitTimeout: 5},
  {name: 'execution and memory', contractName: 'Check phase D execution and memory contracts', runName: 'Run Java execution and memory compatibility',
    uploadName: 'Upload Java execution and memory ledger', unitCommand: executionMemoryUnitCommand, runnerCommand: executionMemoryRunnerCommand,
    stepId: 'java_execution_memory', ledgerBase: 'java-execution-memory', unitTimeout: 5},
  {name: 'thread lifecycle', contractName: 'Check phase D thread lifecycle contracts', runName: 'Run Java thread lifecycle compatibility',
    uploadName: 'Upload Java thread lifecycle ledger', unitCommand: threadLifecycleUnitCommand, runnerCommand: threadLifecycleRunnerCommand,
    stepId: 'java_thread_lifecycle', ledgerBase: 'java-thread-lifecycle', unitTimeout: 5},
  {name: 'concurrent libraries', contractName: 'Check phase D concurrent libraries contracts', runName: 'Run Java concurrent libraries compatibility',
    uploadName: 'Upload Java concurrent libraries ledger', unitCommand: concurrentLibrariesUnitCommand, runnerCommand: concurrentLibrariesRunnerCommand,
    stepId: 'java_concurrent_libraries', ledgerBase: 'java-concurrent-libraries', unitTimeout: 5},
  {name: 'reference lifecycle', contractName: 'Check phase D reference lifecycle contracts', runName: 'Run Java reference lifecycle compatibility',
    uploadName: 'Upload Java reference lifecycle ledger', unitCommand: referenceLifecycleUnitCommand, runnerCommand: referenceLifecycleRunnerCommand,
    stepId: 'java_reference_lifecycle', ledgerBase: 'java-reference-lifecycle', unitTimeout: 5},
]) {
  for (const replacement of ['echo selected contracts checked', gate.runnerCommand.replace(' --browser', ' --diagnostic'),
    ...['--case selected', '--group selected', '--fixture selected', '--host node', '--guest node', '--skip-native',
      '--allow-oracle-waiver', '; exit 0', '| tee selected.log'].map(suffix => gate.runnerCommand + ' ' + suffix),
    'DOPPIO_VERIFY_SOURCE=1 ' + gate.runnerCommand]) {
    expectCheckerFailure(`filtered, diagnostic or swallowed ${gate.name} runner: ${replacement}`,
      {workflow: replaceRequired(realWorkflow, `run: ${gate.runnerCommand}\n`, `run: ${replacement}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract');
  }
  for (const replacement of [gate.unitCommand.replace('node --test', 'node --test --test-name-pattern=selected'),
    gate.unitCommand + ' --test-name-pattern=selected', 'DOPPIO_VERIFY_SOURCE=1 ' + gate.unitCommand,
    gate.unitCommand + '; exit 0', 'echo selected contracts checked']) {
    expectCheckerFailure(`filtered or substituted ${gate.name} units: ${replacement}`,
      {workflow: replaceRequired(realWorkflow, `run: ${gate.unitCommand}\n`, `run: ${replacement}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract');
  }
  for (const name of [gate.contractName, gate.runName, gate.uploadName]) {
    for (const field of ['if: false', '"if": false', 'continue-on-error: true', 'continue-on-error: false',
      'shell: bash {0}', 'working-directory: ignored', 'env: {DOPPIO_VERIFY_SOURCE: 1}']) {
      expectCheckerFailure(`${name} gains noncanonical scheduling/context field ${field}`,
        {workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        ${field}\n`)},
        'exact bounded, fail-closed baseline command or artifact contract');
    }
    const start = realWorkflow.indexOf(`      - name: ${name}\n`), end = realWorkflow.indexOf('\n      - name:', start + 1) + 1;
    if (start < 0 || end <= start) throw new Error('Missing complete new phase fixture ' + name);
    const block = realWorkflow.slice(start, end);
    expectCheckerFailure(`duplicate ${gate.name} step ${name}`, {workflow: replaceRequired(realWorkflow, block, block + block)},
      `contain the ${name} step exactly once`);
    if (name !== gate.uploadName) expectCheckerFailure(`renamed duplicate ${gate.name} command ${name}`,
      {workflow: replaceRequired(realWorkflow, block, block + block.replace(`- name: ${name}\n`, '- name: Duplicate phase C command\n'))},
      `execute ${gate.name} command exactly once`);
  }
  for (const [name, minutes, command] of [[gate.contractName, gate.unitTimeout || 3, gate.unitCommand], [gate.runName, 40, gate.runnerCommand]]) {
    for (const replacement of ['timeout-minutes: 0', 'timeout-minutes: 1000', `timeout-minutes: "${minutes}"`,
      `timeout-minutes: \${{ ${minutes} }}`, `timeout-minutes: ${minutes}\n        timeout-minutes: ${minutes}`, `"timeout-minutes": ${minutes}`]) {
      expectCheckerFailure(`unbounded or ambiguous ${name} timeout: ${replacement}`,
        {workflow: replaceRequired(realWorkflow, `timeout-minutes: ${minutes}\n        run: ${command}\n`, `${replacement}\n        run: ${command}\n`)},
        'exact bounded, fail-closed baseline command or artifact contract');
    }
  }
  const condition = `if: always() && steps.${gate.stepId}.outcome != 'skipped'`, ledger = `path: build/${gate.ledgerBase}-results.json`;
  for (const other of ['java-methodhandle-core', 'java-methodhandle-collection', 'java-methodhandle-varhandle',
    'java-methodhandle-bootstrap', 'java-methodhandle-hidden-class', 'java-methodhandle-nominal-constant', 'java-classfile-api', 'java-classfile-controlflow', 'java-classfile-extended', 'java-classfile-hierarchy', 'java-classfile-instructions',
    'java-classfile-debug', 'java-classfile-declarations', 'java-classfile-structural', 'java-classfile-verifier', 'java-classfile-parser', 'java-classfile-sealing', 'java-execution-memory', 'java-thread-lifecycle', 'java-concurrent-libraries', 'java-reference-lifecycle']) if (other !== gate.ledgerBase) {
    expectCheckerFailure(`cross-wired ${gate.name} ledger to ${other}`,
      {workflow: replaceRequired(realWorkflow, ledger, `path: build/${other}-results.json`)},
      'exact bounded, fail-closed baseline command or artifact contract');
  }
  for (const [original, replacement] of [[condition, "if: always() && steps.java_final_language.outcome != 'skipped'"],
    [ledger, `path: build/${gate.ledgerBase}-native-only-results.json`], [ledger, `path: build/${gate.ledgerBase}-diagnostic-results.json`],
    [`${condition}\n        uses: actions/upload-artifact@v7`, `${condition}\n        uses: actions/upload-artifact@v6`],
    [`${ledger}\n          archive: false\n          if-no-files-found: error\n          retention-days: 7`,
      `${ledger}\n          archive: false\n          if-no-files-found: error\n          retention-days: 0`]]) {
    expectCheckerFailure(`discarded or diagnostic ${gate.name} raw ledger: ${original}`,
      {workflow: replaceRequired(realWorkflow, original, replacement)}, 'exact bounded, fail-closed baseline command or artifact contract');
  }
}

// B4d must execute the whole genuine two-release/three-host runner, never a
// filtered diagnostic or a replacement command that merely reports success.
for (const command of [
  'echo invocation compatibility checked',
  invocationEvolutionRunnerCommand + ' --case default-interface-positive',
  invocationEvolutionRunnerCommand + ' --guest node',
  invocationEvolutionRunnerCommand + ' --skip-native',
  invocationEvolutionRunnerCommand + ' --allow-oracle-waiver',
  invocationEvolutionRunnerCommand + '; exit 0',
  invocationEvolutionRunnerCommand + ' | tee invocation.log',
  'DOPPIO_VERIFY_SOURCE=1 ' + invocationEvolutionRunnerCommand,
]) {
  expectCheckerFailure(
    `incomplete or non-failing evolved invocation runner: ${command}`,
    {workflow: replaceRequired(realWorkflow, `run: ${invocationEvolutionRunnerCommand}\n`, `run: ${command}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const name of ['Check phase B invocation evolution contracts', 'Run Java invocation evolution compatibility',
  'Upload Java invocation evolution ledger']) {
  for (const field of ['if: false', 'continue-on-error: false', 'shell: bash {0}', 'working-directory: ignored']) {
    expectCheckerFailure(
      `${name} gains noncanonical scheduling field ${field}`,
      {workflow: replaceRequired(realWorkflow, `      - name: ${name}\n`, `      - name: ${name}\n        ${field}\n`)},
      'exact bounded, fail-closed baseline command or artifact contract'
    );
  }
  const start = realWorkflow.indexOf(`      - name: ${name}\n`);
  const end = realWorkflow.indexOf('\n      - name:', start + 1) + 1;
  if (start < 0 || end <= start) throw new Error('Missing bounded invocation step fixture: ' + name);
  const block = realWorkflow.slice(start, end);
  expectCheckerFailure(
    `duplicate evolved invocation step ${name}`,
    {workflow: replaceRequired(realWorkflow, block, block + block)},
    `contain the ${name} step exactly once`
  );
}

for (const replacement of ['timeout-minutes: 0', 'timeout-minutes: 1000', 'timeout-minutes: "1"',
  'timeout-minutes: ${{ 1 }}', 'timeout-minutes: 1\n        timeout-minutes: 1']) {
  expectCheckerFailure(
    `unbounded or ambiguous evolved invocation contract timeout: ${replacement}`,
    {workflow: replaceRequired(realWorkflow,
      'Check phase B invocation evolution contracts\n        timeout-minutes: 1\n',
      `Check phase B invocation evolution contracts\n        ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

for (const [original, replacement] of [
  ['id: java_invocation_evolution\n        timeout-minutes: 20\n', 'id: java_invocation_evolution\n'],
  ['id: java_invocation_evolution\n        timeout-minutes: 20\n', 'id: java_invocation_evolution\n        timeout-minutes: "20"\n'],
  ["if: always() && steps.java_invocation_evolution.outcome != 'skipped'", "if: always() && steps.java_member_access.outcome != 'skipped'"],
  ["if: always() && steps.java_invocation_evolution.outcome != 'skipped'", 'if: failure()'],
  ['path: build/java-invocation-evolution-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 7',
    'path: build/java-invocation-evolution-results.json\n          archive: false\n          if-no-files-found: error\n          retention-days: 1'],
]) {
  expectCheckerFailure(
    `incomplete invocation timeout or attempted-step ledger contract: ${original}`,
    {workflow: replaceRequired(realWorkflow, original, replacement)},
    'exact bounded, fail-closed baseline command or artifact contract'
  );
}

expectCheckerFailure(
  'Java compatibility tooling before Chromium installation',
  { workflow: swapAdjacentSteps(realWorkflow, 'Install Java compatibility Chromium', 'Check Java compatibility baseline tooling') },
  'remain in dependency order'
);

expectCheckerFailure(
  'Java compatibility execution before toolchain preparation',
  { workflow: swapAdjacentSteps(realWorkflow, 'Prepare pinned Java compatibility toolchains', 'Run genuine Java 21 and 25 seed fixtures') },
  'remain in dependency order'
);

expectCheckerFailure(
  'Java 25 launcher gate before the seed execution dependency',
  { workflow: swapAdjacentSteps(realWorkflow, 'Run genuine Java 21 and 25 seed fixtures', 'Run final Java 25 launcher compatibility') },
  'remain in dependency order'
);

expectCheckerFailure(
  'phase A inventory before pinned toolchain preparation',
  { workflow: swapAdjacentSteps(realWorkflow, 'Prepare pinned Java compatibility toolchains', 'Verify complete phase A requirements inventory') },
  'remain in dependency order'
);

expectCheckerFailure(
  'phase A execution evidence before admission results',
  { workflow: swapAdjacentSteps(realWorkflow, 'Run Java class-file version compatibility', 'Verify current-commit phase A execution evidence') },
  'remain in dependency order'
);

expectCheckerFailure(
  'initialization host gate before its unit and manifest contracts',
  { workflow: swapAdjacentSteps(realWorkflow, 'Check phase B initialization contracts', 'Run Java initialization compatibility') },
  'remain in dependency order'
);

expectCheckerFailure(
  'initialization ledger upload before its executions',
  { workflow: swapAdjacentSteps(realWorkflow, 'Run Java initialization compatibility', 'Upload Java initialization ledger') },
  'remain in dependency order'
);

expectCheckerFailure(
  'uncaught exit host gate before its completion and ledger contracts',
  { workflow: swapAdjacentSteps(realWorkflow, 'Check main exit status contracts', 'Run Java uncaught-exception exit compatibility') },
  'remain in dependency order'
);

expectCheckerFailure(
  'structure host gate before its parser and corpus contracts',
  { workflow: swapAdjacentSteps(realWorkflow, 'Check phase B structural contracts', 'Run Java class-file structural compatibility') },
  'remain in dependency order'
);

expectCheckerFailure(
  'structure ledger upload before its executions',
  { workflow: swapAdjacentSteps(realWorkflow, 'Run Java class-file structural compatibility', 'Upload Java class-file structural ledger') },
  'remain in dependency order'
);

for (const [firstName, secondName] of [
  ['Upload Java class-file structural ledger', 'Check phase B bytecode verification contracts'],
  ['Check phase B bytecode verification contracts', 'Run Java bytecode verification compatibility'],
  ['Run Java bytecode verification compatibility', 'Upload Java bytecode verification ledger'],
  ['Upload Java bytecode verification ledger', 'Check phase B class derivation contracts'],
]) {
  expectCheckerFailure(
    `bytecode verification dependency reversed: ${firstName} before ${secondName}`,
    { workflow: swapAdjacentSteps(realWorkflow, firstName, secondName) },
    'remain in dependency order'
  );
}

for (const [firstName, secondName] of [
  ['Check phase B class derivation contracts', 'Run Java class derivation compatibility'],
  ['Run Java class derivation compatibility', 'Upload Java class derivation ledger'],
  ['Upload Java class derivation ledger', 'Check phase B loading constraint contracts'],
]) {
  expectCheckerFailure(
    `class derivation dependency reversed: ${firstName} before ${secondName}`,
    { workflow: swapAdjacentSteps(realWorkflow, firstName, secondName) },
    'remain in dependency order'
  );
}

for (const [firstName, secondName] of [
  ['Check phase B loading constraint contracts', 'Run Java loading constraint compatibility'],
  ['Run Java loading constraint compatibility', 'Upload Java loading constraint ledger'],
  ['Upload Java loading constraint ledger', 'Check phase B member resolution contracts'],
]) {
  expectCheckerFailure(
    `loading constraint dependency reversed: ${firstName} before ${secondName}`,
    { workflow: swapAdjacentSteps(realWorkflow, firstName, secondName) },
    'remain in dependency order'
  );
}

for (const [firstName, secondName] of [
  ['Check phase B member resolution contracts', 'Run Java member resolution compatibility'],
  ['Run Java member resolution compatibility', 'Upload Java member resolution ledger'],
  ['Upload Java member resolution ledger', 'Check phase B member access contracts'],
  ['Check phase B member access contracts', 'Run Java member access compatibility'],
  ['Run Java member access compatibility', 'Upload Java member access ledger'],
  ['Upload Java member access ledger', 'Check phase B invocation evolution contracts'],
  ['Check phase B invocation evolution contracts', 'Run Java invocation evolution compatibility'],
  ['Run Java invocation evolution compatibility', 'Upload Java invocation evolution ledger'],
  ['Upload Java invocation evolution ledger', 'Check phase B core semantics contracts'],
  ['Check phase B core semantics contracts', 'Run Java core semantics compatibility'],
  ['Run Java core semantics compatibility', 'Upload Java core semantics ledger'],
  ['Upload Java core semantics ledger', 'Check phase B record semantics contracts'],
  ['Check phase B record semantics contracts', 'Run Java record semantics compatibility'],
  ['Run Java record semantics compatibility', 'Upload Java record semantics ledger'],
  ['Upload Java record semantics ledger', 'Check phase B sealed semantics contracts'],
  ['Check phase B sealed semantics contracts', 'Run Java sealed semantics compatibility'],
  ['Run Java sealed semantics compatibility', 'Upload Java sealed semantics ledger'],
  ['Upload Java sealed semantics ledger', 'Check phase B final language contracts'],
  ['Check phase B final language contracts', 'Run final Java language compatibility'],
  ['Run final Java language compatibility', 'Upload final Java language ledger'],
  ['Upload final Java language ledger', 'Run retained final Java language compatibility'],
  ['Run retained final Java language compatibility', 'Upload retained final Java language ledger'],
  ['Upload retained final Java language ledger', 'Check phase C method handle contracts'],
  ['Check phase C method handle contracts', 'Run Java method handle core compatibility'],
  ['Run Java method handle core compatibility', 'Upload Java method handle core ledger'],
  ['Upload Java method handle core ledger', 'Check phase C collection and control flow contracts'],
  ['Check phase C collection and control flow contracts', 'Run Java method handle collection compatibility'],
  ['Run Java method handle collection compatibility', 'Upload Java method handle collection ledger'],
  ['Upload Java method handle collection ledger', 'Check phase C VarHandle execution contracts'],
  ['Check phase C VarHandle execution contracts', 'Run Java VarHandle execution compatibility'],
  ['Run Java VarHandle execution compatibility', 'Upload Java VarHandle execution ledger'],
  ['Upload Java VarHandle execution ledger', 'Check phase C user bootstrap contracts'],
  ['Check phase C user bootstrap contracts', 'Run Java user bootstrap compatibility'],
  ['Run Java user bootstrap compatibility', 'Upload Java user bootstrap ledger'],
  ['Upload Java user bootstrap ledger', 'Check phase C hidden class contracts'],
  ['Check phase C hidden class contracts', 'Run Java hidden class compatibility'],
  ['Run Java hidden class compatibility', 'Upload Java hidden class ledger'],
  ['Upload Java hidden class ledger', 'Check phase C nominal constant contracts'],
  ['Check phase C nominal constant contracts', 'Run Java nominal constant compatibility'],
  ['Run Java nominal constant compatibility', 'Upload Java nominal constant ledger'],
  ['Upload Java nominal constant ledger', 'Check evolved switch ledger contract'],
  ['Upload Java class-file declarations ledger', 'Check phase C class-file structural contracts'],
  ['Check phase C class-file structural contracts', 'Run Java public class-file structural compatibility'],
  ['Run Java public class-file structural compatibility', 'Upload Java public class-file structural ledger'],
  ['Upload Java public class-file structural ledger', 'Check phase C public class-file verifier contracts'],
  ['Check phase C public class-file verifier contracts', 'Run Java public class-file verifier compatibility'],
  ['Run Java public class-file verifier compatibility', 'Upload Java public class-file verifier ledger'],
  ['Upload Java public class-file verifier ledger', 'Check phase C public class-file parser contracts'],
  ['Check phase C public class-file parser contracts', 'Run Java public class-file parser compatibility'],
  ['Run Java public class-file parser compatibility', 'Upload Java public class-file parser ledger'],
  ['Upload Java public class-file parser ledger', 'Check phase C public class-file sealing contracts'],
  ['Check phase C public class-file sealing contracts', 'Run Java public class-file sealing compatibility'],
  ['Run Java public class-file sealing compatibility', 'Upload Java public class-file sealing ledger'],
  ['Upload Java public class-file sealing ledger', 'Check phase D execution and memory contracts'],
  ['Check phase D execution and memory contracts', 'Run Java execution and memory compatibility'],
  ['Run Java execution and memory compatibility', 'Upload Java execution and memory ledger'],
  ['Upload Java execution and memory ledger', 'Check phase D thread lifecycle contracts'],
  ['Check phase D thread lifecycle contracts', 'Run Java thread lifecycle compatibility'],
  ['Run Java thread lifecycle compatibility', 'Upload Java thread lifecycle ledger'],
  ['Upload Java thread lifecycle ledger', 'Check phase D concurrent libraries contracts'],
  ['Check phase D concurrent libraries contracts', 'Run Java concurrent libraries compatibility'],
  ['Run Java concurrent libraries compatibility', 'Upload Java concurrent libraries ledger'],
  ['Upload Java concurrent libraries ledger', 'Check phase D reference lifecycle contracts'],
  ['Check phase D reference lifecycle contracts', 'Run Java reference lifecycle compatibility'],
  ['Run Java reference lifecycle compatibility', 'Upload Java reference lifecycle ledger'],
  ['Upload Java reference lifecycle ledger', 'Check evolved switch ledger contract'],
]) {
  expectCheckerFailure(
    `member resolution/access dependency reversed: ${firstName} before ${secondName}`,
    {workflow: swapAdjacentSteps(realWorkflow, firstName, secondName)},
    'remain in dependency order'
  );
}

expectCheckerFailure(
  'uncaught exit upload before its native and guest executions',
  { workflow: swapAdjacentSteps(realWorkflow, 'Run Java uncaught-exception exit compatibility', 'Upload Java uncaught-exception exit ledger') },
  'remain in dependency order'
);

expectCheckerFailure(
  'class version host gate before the parser/loader admission check',
  { workflow: swapAdjacentSteps(realWorkflow, 'Check class-file version admission', 'Run Java class-file version compatibility') },
  'remain in dependency order'
);

expectCheckerFailure(
  'evolved switch gate before the class-version admission dependency',
  { workflow: swapAdjacentSteps(realWorkflow, 'Check evolved switch ledger contract', 'Run evolved enum and sealed switch compatibility') },
  'remain in dependency order'
);

expectCheckerFailure(
  'missing Pages smoke retry step',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Pages smoke retry',
      '      - name: Check Pages smoke retry removed'
    ),
  },
  'missing the "Check Pages smoke retry" step'
);

for (const [label, replacement, expectedMessage] of [
  [
    'non-failing Pages smoke retry command',
    '        timeout-minutes: 1\n' +
      '        run: node ci/pages_browser_smoke_retry_test.mjs || true',
    'must run node ci/pages_browser_smoke_retry_test.mjs directly',
  ],
  [
    'echo-only Pages smoke retry command',
    '        timeout-minutes: 1\n' +
      '        run: echo node ci/pages_browser_smoke_retry_test.mjs',
    'must run node ci/pages_browser_smoke_retry_test.mjs directly',
  ],
  [
    'excessive Pages smoke retry timeout',
    '        timeout-minutes: 4\n        run: node ci/pages_browser_smoke_retry_test.mjs',
    'timeout must be between 1 and 3 minutes',
  ],
  [
    'continue-on-error Pages smoke retry step',
    '        timeout-minutes: 1\n        continue-on-error: true\n' +
      '        run: node ci/pages_browser_smoke_retry_test.mjs',
    'must not set continue-on-error',
  ],
]) {
  expectCheckerFailure(
    label,
    {
      workflow: replaceRequired(
        realWorkflow,
        '        timeout-minutes: 1\n        run: node ci/pages_browser_smoke_retry_test.mjs',
        replacement
      ),
    },
    expectedMessage
  );
}

expectCheckerFailure(
  'workflow write permission',
  { workflow: replaceRequired(realWorkflow, 'permissions:\n  contents: read', 'permissions:\n  contents: write') },
  'permissions must be exactly contents: read'
);

expectCheckerFailure(
  'old checkout action',
  { workflow: replaceRequired(realWorkflow, 'actions/checkout@v7', 'actions/checkout@v6') },
  'runtime job must use checkout@v7'
);

expectCheckerFailure(
  'inline-comment-only checkout action',
  {
    workflow: replaceRequired(
      realWorkflow,
      'uses: actions/checkout@v7',
      'uses: actions/checkout@v6 # uses: actions/checkout@v7'
    ),
  },
  'runtime job must use checkout@v7'
);

expectCheckerFailure(
  'short runtime timeout',
  { workflow: replaceRequired(realWorkflow, '  runtime:\n', '  runtime:\n').replace('    timeout-minutes: 180', '    timeout-minutes: 90') },
  'runtime job timeout must be between 120 and 180 minutes'
);

expectCheckerFailure(
  'insufficient compiler setup headroom',
  { workflow: replaceRequired(realWorkflow,
    '    needs: runtime\n    runs-on: ubuntu-latest\n    timeout-minutes: 180',
    '    needs: runtime\n    runs-on: ubuntu-latest\n    timeout-minutes: 150') },
  'must be 180 minutes and leave at least 45 minutes beyond the maximum declared outer shard budget'
);

expectCheckerFailure(
  'replaced Mesa scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/mesa_test_regression_test.cjs',
      '        run: true'
    ),
  },
  'Mesa scheduling check must run node ci/mesa_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'comment-only Mesa scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/mesa_test_regression_test.cjs',
      '        run: true # node ci/mesa_test_regression_test.cjs'
    ),
  },
  'Mesa scheduling check must run node ci/mesa_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'excessive Mesa scheduling timeout',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Mesa fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Mesa fixture scheduling\n        timeout-minutes: 4'
    ),
  },
  'Mesa scheduling check timeout must be between 1 and 3 minutes'
);

for (const [label, field, expectedField] of [
  ['conditional Mesa scheduling step', '        if: false\n', 'if'],
  ['quoted conditional Mesa scheduling step', '        "if": false\n', 'if'],
  ['non-failing Mesa scheduling step', '        continue-on-error: true\n', 'continue-on-error'],
  ['custom-shell Mesa scheduling step', '        shell: /bin/true {0}\n', 'shell'],
]) {
  expectCheckerFailure(
    label,
    {
      workflow: replaceRequired(
        realWorkflow,
        '      - name: Check Mesa fixture scheduling\n',
        `      - name: Check Mesa fixture scheduling\n${field}`
      ),
    },
    `Mesa scheduling check must not set ${expectedField}`
  );
}

expectCheckerFailure(
  'additional Mesa scheduling field',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Mesa fixture scheduling\n',
      '      - name: Check Mesa fixture scheduling\n        working-directory: .\n'
    ),
  },
  'Mesa scheduling check may contain only timeout-minutes and run'
);

expectCheckerFailure(
  'duplicate Mesa scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/mesa_test_regression_test.cjs',
      '        run: node ci/mesa_test_regression_test.cjs\n        run: true'
    ),
  },
  'Mesa scheduling check must run node ci/mesa_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'replaced Wait scheduling marker',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling',
      '      - name: Check Wait fixture scheduling removed'
    ),
  },
  'missing the "Check Wait fixture scheduling" step'
);

expectCheckerFailure(
  'comment-only Wait scheduling marker',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling',
      '      - name: Check Wait fixture scheduling removed\n' +
        '      # - name: Check Wait fixture scheduling'
    ),
  },
  'missing the "Check Wait fixture scheduling" step'
);

expectCheckerFailure(
  'replaced Wait scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/wait_test_regression_test.cjs',
      '        run: true'
    ),
  },
  'Wait scheduling check must run node ci/wait_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'comment-only Wait scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/wait_test_regression_test.cjs',
      '        run: true # node ci/wait_test_regression_test.cjs'
    ),
  },
  'Wait scheduling check must run node ci/wait_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'missing Wait scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/wait_test_regression_test.cjs\n',
      ''
    ),
  },
  'Wait scheduling check must run node ci/wait_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'quoted Wait scheduling run key',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/wait_test_regression_test.cjs',
      '        "run": node ci/wait_test_regression_test.cjs'
    ),
  },
  'Wait scheduling check must run node ci/wait_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'duplicate Wait scheduling command',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        run: node ci/wait_test_regression_test.cjs',
      '        run: node ci/wait_test_regression_test.cjs\n        run: true'
    ),
  },
  'Wait scheduling check must run node ci/wait_test_regression_test.cjs directly'
);

expectCheckerFailure(
  'missing Wait scheduling timeout',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Wait fixture scheduling'
    ),
  },
  'Wait scheduling check must set exactly one numeric timeout-minutes'
);

expectCheckerFailure(
  'nonnumeric Wait scheduling timeout',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: two'
    ),
  },
  'Wait scheduling check must set exactly one numeric timeout-minutes'
);

expectCheckerFailure(
  'quoted Wait scheduling timeout value',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: "2"'
    ),
  },
  'Wait scheduling check must set exactly one numeric timeout-minutes'
);

expectCheckerFailure(
  'quoted Wait scheduling timeout key',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Wait fixture scheduling\n        "timeout-minutes": 2'
    ),
  },
  'Wait scheduling check must set exactly one numeric timeout-minutes'
);

expectCheckerFailure(
  'duplicate Wait scheduling timeout',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Wait fixture scheduling\n' +
        '        timeout-minutes: 2\n' +
        '        timeout-minutes: 1'
    ),
  },
  'Wait scheduling check must set exactly one numeric timeout-minutes'
);

expectCheckerFailure(
  'excessive Wait scheduling timeout',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 2',
      '      - name: Check Wait fixture scheduling\n        timeout-minutes: 4'
    ),
  },
  'Wait scheduling check timeout must be between 1 and 3 minutes'
);

for (const [label, field, expectedField] of [
  ['conditional Wait scheduling step', '        if: false\n', 'if'],
  ['quoted conditional Wait scheduling step', '        "if": false\n', 'if'],
  ['non-failing Wait scheduling step', '        continue-on-error: true\n', 'continue-on-error'],
  ['quoted non-failing Wait scheduling step', '        "continue-on-error": true\n',
    'continue-on-error'],
  ['custom-shell Wait scheduling step', '        shell: /bin/true {0}\n', 'shell'],
  ['quoted custom-shell Wait scheduling step', '        "shell": /bin/true {0}\n', 'shell'],
]) {
  expectCheckerFailure(
    label,
    {
      workflow: replaceRequired(
        realWorkflow,
        '      - name: Check Wait fixture scheduling\n',
        `      - name: Check Wait fixture scheduling\n${field}`
      ),
    },
    `Wait scheduling check must not set ${expectedField}`
  );
}

expectCheckerFailure(
  'additional Wait scheduling field',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Check Wait fixture scheduling\n',
      '      - name: Check Wait fixture scheduling\n        working-directory: .\n'
    ),
  },
  'Wait scheduling check may contain only timeout-minutes and run'
);

expectCheckerFailure(
  'duplicate Wait scheduling marker',
  {
    workflow: replaceRequired(
      realWorkflow,
      '      - name: Run Java 17 legacy compatibility tests',
      '      - name: Check Wait fixture scheduling\n' +
        '        timeout-minutes: 2\n' +
        '        run: node ci/wait_test_regression_test.cjs\n\n' +
        '      - name: Run Java 17 legacy compatibility tests'
    ),
  },
  'must contain the Check Wait fixture scheduling step exactly once'
);

expectCheckerFailure(
  'missing legacy oracle task',
  { workflow: replaceRequired(realWorkflow, 'run_java:default', 'run_java_removed:default') },
  'legacy gate must run run_java:default'
);

expectCheckerFailure(
  'comment-only legacy oracle task',
  {
    workflow: replaceRequired(
      realWorkflow,
      '          check_jdk find_native_java run_java:default lineending:default',
      '          check_jdk find_native_java run_java_removed:default lineending:default\n' +
        '          # run_java:default'
    ),
  },
  'legacy gate must run run_java:default'
);

expectCheckerFailure(
  'inline-comment-only legacy oracle task',
  {
    workflow: replaceRequired(
      realWorkflow,
      '          check_jdk find_native_java run_java:default lineending:default',
      '          check_jdk find_native_java true # run_java:default lineending:default'
    ),
  },
  'legacy gate must run run_java:default'
);

expectCheckerFailure(
  'externally cached legacy oracle',
  { workflow: replaceRequired(realWorkflow, 'run_java:default', 'newer:run_java:default') },
  'fingerprint cache directly'
);

expectCheckerFailure(
  'old upload action',
  { workflow: replaceRequired(realWorkflow, 'id: upload_runtime\n        uses: actions/upload-artifact@v7', 'id: upload_runtime\n        uses: actions/upload-artifact@v6') },
  'upload one raw deterministic runtime tar with upload-artifact@v7'
);

expectCheckerFailure(
  'comment-only upload action',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        id: upload_runtime\n        uses: actions/upload-artifact@v7',
      '        id: upload_runtime\n        uses: actions/upload-artifact@v6\n        # uses: actions/upload-artifact@v7'
    ),
  },
  'upload one raw deterministic runtime tar with upload-artifact@v7'
);

expectCheckerFailure(
  'inline-comment-only upload action',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        id: upload_runtime\n        uses: actions/upload-artifact@v7',
      '        id: upload_runtime\n        uses: actions/upload-artifact@v6 # uses: actions/upload-artifact@v7'
    ),
  },
  'upload one raw deterministic runtime tar with upload-artifact@v7'
);

expectCheckerFailure(
  'ignored raw upload name',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        with:\n          path: ${{ steps.bundle_runtime.outputs.archive_path }}',
      '        with:\n          name: ignored-runtime-name\n          path: ${{ steps.bundle_runtime.outputs.archive_path }}'
    ),
  },
  'upload-artifact@v7 ignores name'
);

expectCheckerFailure(
  'old raw download action',
  { workflow: replaceRequired(realWorkflow, 'actions/download-artifact@v8', 'actions/download-artifact@v7') },
  'download the raw runtime artifact with download-artifact@v8'
);

expectCheckerFailure(
  'comment-only raw download action',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        uses: actions/download-artifact@v8',
      '        uses: actions/download-artifact@v7\n        # uses: actions/download-artifact@v8'
    ),
  },
  'download the raw runtime artifact with download-artifact@v8'
);

expectCheckerFailure(
  'inline-comment-only raw download action',
  {
    workflow: replaceRequired(
      realWorkflow,
      '        uses: actions/download-artifact@v8',
      '        uses: actions/download-artifact@v7 # uses: actions/download-artifact@v8'
    ),
  },
  'download the raw runtime artifact with download-artifact@v8'
);

expectCheckerFailure(
  'fail-fast compiler matrix',
  { workflow: replaceRequired(realWorkflow, 'fail-fast: false', 'fail-fast: true') },
  'compiler matrix must set fail-fast: false'
);

expectCheckerFailure(
  'matrix manifest drift',
  { workflow: replaceRequired(realWorkflow, ', compiler-08]', ']') },
  'compiler matrix must exactly match the checked-in shard manifest order'
);

expectCheckerFailure(
  'missing explicit artifact digest verification',
  {
    workflow: replaceRequired(
      realWorkflow,
      '--sha256 "${{ needs.runtime.outputs.runtime-archive-sha256 }}"',
      '--transport-digest "${{ needs.runtime.outputs.runtime-archive-sha256 }}"'
    ),
  },
  'artifact integrity gate is missing --sha256'
);

expectCheckerFailure(
  'comment-only artifact verifier',
  {
    workflow: replaceRequired(
      realWorkflow,
      '          node ci/modern_java_runtime_artifact.mjs verify\n',
      '          node ci/unverified_runtime_artifact.mjs install\n' +
        '          # node ci/modern_java_runtime_artifact.mjs verify\n'
    ),
  },
  'compiler artifact integrity gate is missing node ci/modern_java_runtime_artifact.mjs verify'
);

expectCheckerFailure(
  'inline-comment-only artifact verifier',
  {
    workflow: replaceRequired(
      realWorkflow,
      '          node ci/modern_java_runtime_artifact.mjs verify\n',
      '          true # node ci/modern_java_runtime_artifact.mjs verify\n'
    ),
  },
  'compiler artifact integrity gate is missing node ci/modern_java_runtime_artifact.mjs verify'
);

expectCheckerFailure(
  'runtime publication ordering',
  {
    workflow: swapAdjacentSteps(
      realWorkflow,
      'Verify compiler bootstrap overlay',
      'Bundle deterministic compiler runtime inputs'
    ),
  },
  'runtime gates and artifact publication must remain in dependency order'
);

expectCheckerFailure(
  'Mesa scheduling ordering',
  {
    workflow: swapAdjacentSteps(
      realWorkflow,
      'Check Mesa fixture scheduling',
      'Check Wait fixture scheduling'
    ),
  },
  'runtime gates and artifact publication must remain in dependency order'
);

expectCheckerFailure(
  'Wait scheduling ordering',
  {
    workflow: swapAdjacentSteps(
      realWorkflow,
      'Check Wait fixture scheduling',
      'Run Java 17 legacy compatibility tests'
    ),
  },
  'runtime gates and artifact publication must remain in dependency order'
);

expectCheckerFailure(
  'spoofed Wait scheduling ordering',
  {
    workflow: replaceRequired(
      swapAdjacentSteps(
        realWorkflow,
        'Check Wait fixture scheduling',
        'Run Java 17 legacy compatibility tests'
      ),
      '        id: bundle_runtime\n',
      '        id: bundle_runtime\n' +
        '        env:\n' +
        '          SPOOFED_STEP: "- name: Check Wait fixture scheduling"\n'
    ),
  },
  'runtime gates and artifact publication must remain in dependency order'
);

expectCheckerFailure(
  'compiler verification ordering',
  {
    workflow: swapAdjacentSteps(
      realWorkflow,
      'Self-test transferred compiler runtime inputs',
      'Run compiler smoke shard'
    ),
  },
  'verify the artifact before running sequential shard scripts'
);

expectCheckerFailure(
  'missing run-attempt artifact identity',
  { workflow: replaceRequired(realWorkflow, '--run-attempt "$GITHUB_RUN_ATTEMPT"', '--run-attempt "1"') },
  'runtime artifact bundle step is missing --run-attempt'
);

expectCheckerFailure(
  'compiler uses consumer rerun attempt',
  {
    workflow: replaceRequired(
      realWorkflow,
      '--run-attempt "${{ needs.runtime.outputs.runtime-run-attempt }}"',
      '--run-attempt "$GITHUB_RUN_ATTEMPT"'
    ),
  },
  'compiler artifact integrity gate is missing --run-attempt'
);

expectCheckerFailure(
  'missing source snapshot verification',
  {
    workflow: replaceRequired(
      realWorkflow,
      'node ci/modern_java_runtime_artifact.mjs verify-source',
      'node ci/modern_java_runtime_artifact.mjs verify-label-only'
    ),
  },
  'source snapshot integrity gate is missing'
);

expectCheckerFailure(
  'short runtime artifact retention',
  {
    workflow: replaceRequired(
      realWorkflow,
      'path: ${{ steps.bundle_runtime.outputs.archive_path }}\n          archive: false\n          if-no-files-found: error\n          retention-days: 7',
      'path: ${{ steps.bundle_runtime.outputs.archive_path }}\n          archive: false\n          if-no-files-found: error\n          retention-days: 1'
    ),
  },
  'upload one raw deterministic runtime tar'
);

expectCheckerFailure(
  'missing compiler input preparation',
  {
    workflow: replaceRequired(
      realWorkflow,
      'node ci/prepare_modern_java_compiler_inputs.mjs',
      'node ci/prepare_unverified_compiler_inputs.mjs'
    ),
  },
  'verified compiler input preparation is missing'
);

expectCheckerFailure(
  'compiler cache is not keyed by lock',
  {
    workflow: replaceRequired(
      realWorkflow,
      "key: kotlin-compiler-${{ runner.os }}-${{ hashFiles('ci/modern_java_compiler_inputs.lock.json') }}",
      'key: kotlin-compiler-${{ runner.os }}-stale'
    ),
  },
  'must cache the Kotlin compiler'
);

expectCheckerFailure(
  'missing terminal always gate',
  { workflow: replaceRequired(realWorkflow, '    if: always()\n    needs: [runtime, compiler]', '    if: success()\n    needs: [runtime, compiler]') },
  'terminal test job must run with if: always()'
);

expectCheckerFailure(
  'terminal gate ignores compiler result',
  { workflow: replaceRequired(realWorkflow, 'test "$COMPILER_RESULT" = success', 'test "$COMPILER_RESULT" != cancelled') },
  'fail unless both dependency results are success'
);

expectCheckerFailure(
  'comment-only terminal success checks',
  {
    workflow: replaceRequired(
      realWorkflow,
      '          test "$RUNTIME_RESULT" = success\n          test "$COMPILER_RESULT" = success',
      '          true\n' +
        '          # test "$RUNTIME_RESULT" = success\n' +
        '          # test "$COMPILER_RESULT" = success'
    ),
  },
  'fail unless both dependency results are success'
);

expectCheckerFailure(
  'inline-comment-only terminal success check',
  {
    workflow: replaceRequired(
      realWorkflow,
      '          test "$COMPILER_RESULT" = success',
      '          true # test "$COMPILER_RESULT" = success'
    ),
  },
  'fail unless both dependency results are success'
);

{
  const manifest = baseManifest();
  manifest.shards[0].scripts.splice(1, 1);
  expectCheckerFailure('missing smoke', { manifest }, 'shard manifest is missing smoke scripts');
}

{
  const manifest = baseManifest();
  manifest.shards[0].scripts.splice(1, 0, manifest.shards[0].scripts[0]);
  expectCheckerFailure('duplicate smoke', { manifest }, 'shard manifest contains duplicate script');
}

{
  const manifest = baseManifest();
  manifest.shards[0].scripts[0] = 'ci/kotlin_aa01_smoke.sh';
  expectCheckerFailure('unknown smoke', { manifest }, 'references unknown smoke script');
}

expectCheckerFailure(
  'compiler smoke inventory drift',
  {
    extraScripts: {
      'kotlin_inventory_drift_smoke.sh': smokeScript('kotlin', 'inventory_drift'),
    },
  },
  'shard manifest is missing smoke scripts'
);

for (const [language, shardIndex] of [['jruby', 2], ['groovy', 5], ['clojure', 6]]) {
  const manifest = baseManifest();
  manifest.shards[shardIndex].scripts.shift();
  expectCheckerFailure(
    `missing ${language} smoke`,
    { manifest },
    'shard manifest is missing smoke scripts'
  );
}

expectCheckerFailure(
  'hyphenated unsafe smoke inventory name',
  { extraScripts: { 'kotlin-new_smoke.sh': smokeScript('kotlin', 'new') } },
  'inventory contains an unsafe script filename'
);

expectCheckerFailure(
  'whitespace unsafe smoke inventory name',
  { extraScripts: { 'scala new_smoke.sh': smokeScript('scala', 'new') } },
  'inventory contains an unsafe script filename'
);

{
  const manifest = baseManifest();
  manifest.shards[0].scripts[0] = 'ci/../kotlin_a01_smoke.sh';
  expectCheckerFailure('unsafe smoke path', { manifest }, 'contains an unsafe script path');
}

{
  const manifest = baseManifest();
  manifest.shards[0].scripts.reverse();
  expectCheckerFailure('non-deterministic script order', { manifest }, 'deterministic lexical order');
}

expectCheckerFailure(
  'missing compiler forced kill',
  {
    scriptOverrides: {
      'kotlin_a01_smoke.sh': smokeScript('kotlin', 'a01').replace(
        'timeout -k "${kill_after}s" -s INT "${compile_timeout}s" true',
        'node compiler.js'
      ),
    },
  },
  'must preserve timeout -k protection'
);

expectCheckerFailure(
  'unbounded shard budget',
  {
    scriptOverrides: {
      'kotlin_a01_smoke.sh': smokeScript('kotlin', 'a01', 6000),
    },
  },
  'declared timeout budget must not exceed 90 minutes'
);

{
  const compilerLock = structuredClone(realCompilerLock);
  compilerLock.kotlin.sha256 = 'unhashed';
  expectCheckerFailure(
    'unhashed compiler archive',
    { compilerLock },
    'compiler input lock metadata is incomplete or unpinned'
  );
}

{
  const compilerLock = structuredClone(realCompilerLock);
  delete compilerLock.kotlin.size;
  expectCheckerFailure(
    'missing Kotlin compiler archive size',
    { compilerLock },
    'must pin a positive safe-integer size at or below 128 MiB'
  );
}

{
  const compilerLock = structuredClone(realCompilerLock);
  compilerLock.scala.files[0].size = 1.5;
  expectCheckerFailure(
    'invalid Scala compiler input size',
    { compilerLock },
    'invalidly sized file'
  );
}

{
  const compilerLock = structuredClone(realCompilerLock);
  compilerLock.kotlin.size = 128 * 1024 * 1024 + 1;
  expectCheckerFailure(
    'compiler input above absolute size limit',
    { compilerLock },
    'must pin a positive safe-integer size at or below 128 MiB'
  );
}

{
  const compilerLock = structuredClone(realCompilerLock);
  compilerLock.scala.files.push({
    name: 'scala-unknown-2.13.18.jar',
    url: 'https://repo1.maven.org/maven2/org/scala-lang/scala-unknown/2.13.18/scala-unknown-2.13.18.jar',
    sha256: 'a'.repeat(64),
  });
  expectCheckerFailure(
    'extra Scala compiler input',
    { compilerLock },
    'must contain exactly five JARs'
  );
}

{
  const compilerLock = structuredClone(realCompilerLock);
  compilerLock.scala.files[0].url = 'https://example.invalid/compiler.jar';
  expectCheckerFailure(
    'unapproved compiler URL',
    { compilerLock },
    'unsafe or unhashed file'
  );
}

expectCheckerFailure(
  'automatic compiler input redirects',
  {
    compilerInputTool: replaceRequired(
      realCompilerInputTool,
      "redirect: 'manual'",
      "redirect: 'follow'"
    ),
  },
  'compiler input downloads must use finite manually validated redirects'
);

expectCheckerFailure(
  'unbounded compiler input redirects',
  {
    compilerInputTool: replaceRequired(
      realCompilerInputTool,
      'const maximumDownloadRedirects = 5;',
      'const maximumDownloadRedirects = 50;'
    ),
  },
  'compiler input downloads must use finite manually validated redirects'
);

const compilerInputRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-compiler-inputs-'));
try {
  const sourceRoot = path.join(compilerInputRoot, 'source');
  const kotlinPackageRoot = path.join(sourceRoot, 'package', 'lib');
  fs.mkdirSync(kotlinPackageRoot, { recursive: true });
  const kotlinContents = new Map([
    ['kotlin-compiler.jar', 'fixture kotlin compiler\n'],
    ['kotlin-reflect.jar', 'fixture kotlin reflect\n'],
    ['kotlin-stdlib.jar', 'fixture kotlin stdlib\n'],
  ]);
  for (const [name, contents] of kotlinContents) {
    fs.writeFileSync(path.join(kotlinPackageRoot, name), contents);
  }
  const kotlinArchiveSource = path.join(sourceRoot, 'kotlin-compiler-9.9.9.tgz');
  const tarResult = spawnSync(
    'tar',
    ['--create', '--gzip', '--file', kotlinArchiveSource, '--directory', sourceRoot, 'package'],
    { encoding: 'utf8' }
  );
  if (tarResult.error || tarResult.status !== 0) {
    throw new Error(`Unable to create compiler input fixture: ${tarResult.stderr}`);
  }

  const scalaSources = new Map([
    ['java-diff-utils-4.16.jar', 'fixture diff utils\n'],
    ['jline-3.29.0-jdk8.jar', 'fixture jline\n'],
    ['scala-compiler-9.9.9.jar', 'fixture scala compiler\n'],
    ['scala-library-9.9.9.jar', 'fixture scala library\n'],
    ['scala-reflect-9.9.9.jar', 'fixture scala reflect\n'],
  ]);
  for (const [name, contents] of scalaSources) {
    fs.writeFileSync(path.join(sourceRoot, name), contents);
  }

  const fixtureLock = {
    schemaVersion: 2,
    kotlin: {
      version: '9.9.9',
      url: pathToFileURL(kotlinArchiveSource).href,
      archiveName: 'kotlin-compiler-9.9.9.tgz',
      sha256: sha256(fs.readFileSync(kotlinArchiveSource)),
      size: fs.statSync(kotlinArchiveSource).size,
      extractedDirectory: 'kotlin-compiler-9.9.9',
      jars: Object.fromEntries(
        [...kotlinContents.keys()].sort().map((name) => [
          `package/lib/${name}`,
          sha256(fs.readFileSync(path.join(kotlinPackageRoot, name))),
        ])
      ),
    },
    scala: {
      version: '9.9.9',
      files: [...scalaSources.keys()].sort().map((name) => ({
        name,
        url: pathToFileURL(path.join(sourceRoot, name)).href,
        sha256: sha256(fs.readFileSync(path.join(sourceRoot, name))),
        size: fs.statSync(path.join(sourceRoot, name)).size,
      })),
    },
  };
  const lockPath = path.join(compilerInputRoot, 'ci', 'modern_java_compiler_inputs.lock.json');
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, `${JSON.stringify(fixtureLock, null, 2)}\n`);
  const kotlinCache = path.join(compilerInputRoot, 'build', 'kotlin-cache');
  const scalaCache = path.join(compilerInputRoot, 'build', 'scala-cache');
  const markerPath = path.join(compilerInputRoot, 'build', 'marker.json');
  const prepareArguments = [
    '--repo-root', compilerInputRoot,
    '--lock', 'ci/modern_java_compiler_inputs.lock.json',
    '--kotlin-cache', 'build/kotlin-cache',
    '--scala-cache', 'build/scala-cache',
    '--marker', 'build/marker.json',
  ];
  const runPrepare = (extraEnvironment = {}, allowFileUrls = true) => spawnSync(
    process.execPath,
    [compilerInputToolPath, ...prepareArguments],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        MODERN_JAVA_COMPILER_INPUT_ALLOW_FILE_URLS: allowFileUrls ? '1' : '0',
        ...extraEnvironment,
      },
      timeout: 30_000,
      killSignal: 'SIGKILL',
    }
  );
  const firstPrepare = runPrepare();
  if (firstPrepare.status !== 0) {
    throw new Error(`Verified compiler input preparation should pass:\n${firstPrepare.stderr}`);
  }
  fs.writeFileSync(
    path.join(kotlinCache, 'kotlin-compiler-9.9.9', 'package', 'lib', 'kotlin-compiler.jar'),
    'corrupted extracted jar\n'
  );
  fs.writeFileSync(path.join(scalaCache, 'scala-compiler-9.9.9.jar'), 'corrupted scala cache\n');
  const unlockedScalaJar = path.join(scalaCache, 'scala-unlocked-9.9.9.jar');
  fs.writeFileSync(unlockedScalaJar, 'unlocked scala cache input\n');
  fs.writeFileSync(path.join(kotlinCache, 'kotlin-compiler-9.9.9.tgz'), 'corrupted archive\n');
  const restoredPrepare = runPrepare();
  if (restoredPrepare.status !== 0) {
    throw new Error(`Corrupt compiler caches should be restored:\n${restoredPrepare.stderr}`);
  }
  if (
    sha256(fs.readFileSync(path.join(kotlinCache, 'kotlin-compiler-9.9.9.tgz'))) !== fixtureLock.kotlin.sha256 ||
    sha256(fs.readFileSync(path.join(
      kotlinCache,
      'kotlin-compiler-9.9.9',
      'package',
      'lib',
      'kotlin-compiler.jar'
    ))) !== fixtureLock.kotlin.jars['package/lib/kotlin-compiler.jar'] ||
    sha256(fs.readFileSync(path.join(scalaCache, 'scala-compiler-9.9.9.jar'))) !==
      fixtureLock.scala.files.find((file) => file.name === 'scala-compiler-9.9.9.jar').sha256 ||
    !fs.statSync(markerPath).isFile() ||
    !JSON.parse(fs.readFileSync(markerPath, 'utf8')).environmentSha256 ||
    fs.existsSync(unlockedScalaJar) ||
    fs.readdirSync(scalaCache).filter((name) => name.endsWith('.jar')).length !== 5
  ) {
    throw new Error('Compiler input preparation must rehash and restore cache hits from locked sources.');
  }

  const sizeBoundaryFile = fixtureLock.scala.files[0];
  const sizeBoundaryTarget = path.join(scalaCache, sizeBoundaryFile.name);
  const verifiedTargetContents = fs.readFileSync(sizeBoundaryTarget);
  const assertSizeFailureCleanup = (label) => {
    if (!fs.readFileSync(sizeBoundaryTarget).equals(verifiedTargetContents)) {
      throw new Error(`${label} must preserve the previously verified cache target.`);
    }
    if (fs.readdirSync(scalaCache).some((name) => name.includes('.download-'))) {
      throw new Error(`${label} must remove partial compiler input downloads.`);
    }
  };

  const tooLongLock = structuredClone(fixtureLock);
  tooLongLock.scala.files[0].size -= 1;
  fs.writeFileSync(lockPath, `${JSON.stringify(tooLongLock, null, 2)}\n`);
  const tooLongPrepare = runPrepare();
  if (
    tooLongPrepare.status === 0 ||
    !tooLongPrepare.stderr.includes(`exceeds locked size ${tooLongLock.scala.files[0].size} bytes`)
  ) {
    throw new Error(
      `Compiler input preparation must reject a stream longer than its locked size:\n` +
      tooLongPrepare.stderr
    );
  }
  assertSizeFailureCleanup('Too-long compiler input rejection');

  const tooShortLock = structuredClone(fixtureLock);
  tooShortLock.scala.files[0].size += 1;
  fs.writeFileSync(lockPath, `${JSON.stringify(tooShortLock, null, 2)}\n`);
  const tooShortPrepare = runPrepare();
  if (
    tooShortPrepare.status === 0 ||
    !tooShortPrepare.stderr.includes(
      `size mismatch: expected ${tooShortLock.scala.files[0].size} bytes, got ${sizeBoundaryFile.size}`
    )
  ) {
    throw new Error(
      `Compiler input preparation must reject a stream shorter than its locked size:\n` +
      tooShortPrepare.stderr
    );
  }
  assertSizeFailureCleanup('Too-short compiler input rejection');
  fs.writeFileSync(lockPath, `${JSON.stringify(fixtureLock, null, 2)}\n`);

  const zeroSizeLock = structuredClone(fixtureLock);
  zeroSizeLock.kotlin.size = 0;
  fs.writeFileSync(lockPath, `${JSON.stringify(zeroSizeLock, null, 2)}\n`);
  const zeroSizePrepare = runPrepare();
  if (
    zeroSizePrepare.status === 0 ||
    !zeroSizePrepare.stderr.includes('size must be a positive safe integer')
  ) {
    throw new Error(`Compiler input preparation must reject a zero locked size:\n${zeroSizePrepare.stderr}`);
  }

  const fractionalSizeLock = structuredClone(fixtureLock);
  fractionalSizeLock.scala.files[0].size = 1.5;
  fs.writeFileSync(lockPath, `${JSON.stringify(fractionalSizeLock, null, 2)}\n`);
  const fractionalSizePrepare = runPrepare();
  if (
    fractionalSizePrepare.status === 0 ||
    !fractionalSizePrepare.stderr.includes('size must be a positive safe integer')
  ) {
    throw new Error(
      `Compiler input preparation must reject a fractional locked size:\n${fractionalSizePrepare.stderr}`
    );
  }

  const overLimitLock = structuredClone(fixtureLock);
  overLimitLock.kotlin.size = 128 * 1024 * 1024 + 1;
  fs.writeFileSync(lockPath, `${JSON.stringify(overLimitLock, null, 2)}\n`);
  const overLimitPrepare = runPrepare();
  if (
    overLimitPrepare.status === 0 ||
    !overLimitPrepare.stderr.includes('must not exceed the 128 MiB compiler input limit')
  ) {
    throw new Error(
      `Compiler input preparation must reject a locked size above its absolute cap:\n` +
      overLimitPrepare.stderr
    );
  }
  fs.writeFileSync(lockPath, `${JSON.stringify(fixtureLock, null, 2)}\n`);

  const redirectFetchPreload = path.join(compilerInputRoot, 'redirect-fetch.cjs');
  fs.writeFileSync(redirectFetchPreload, [
    "'use strict';",
    "const fs = require('node:fs');",
    'const scenario = JSON.parse(process.env.MODERN_JAVA_COMPILER_REDIRECT_SCENARIO);',
    'const recordPath = process.env.MODERN_JAVA_COMPILER_REDIRECT_RECORD;',
    'const calls = [];',
    'const cancellations = [];',
    'let sharedSignal;',
    'let sameSignal = true;',
    'function record() {',
    '  fs.writeFileSync(recordPath, JSON.stringify({ calls, cancellations, sameSignal }));',
    '}',
    'function responseBody(label, contents, linger = false) {',
    '  let sent = false;',
    '  return new ReadableStream({',
    '    pull(controller) {',
    '      if (sent) return;',
    '      sent = true;',
    '      controller.enqueue(contents);',
    '      if (!linger) controller.close();',
    '    },',
    '    cancel() {',
    '      cancellations.push(label);',
    '      record();',
    '    },',
    '  });',
    '}',
    'function redirect(status, location, label) {',
    '  const headers = location === undefined ? {} : { location };',
    "  return new Response(responseBody(label, Buffer.from('redirect'), true), { status, headers });",
    '}',
    'function terminal(contents, { status = 200, headers = {}, linger = false } = {}) {',
    "  return new Response(responseBody('terminal', contents, linger), { status, headers });",
    '}',
    'globalThis.fetch = async (input, options) => {',
    "  const url = typeof input === 'string' ? input : input.href;",
    '  if (calls.length === 0) {',
    '    sharedSignal = options.signal;',
    '  } else {',
    '    sameSignal &&= sharedSignal === options.signal;',
    '  }',
    '  calls.push({ url, redirect: options.redirect, hasSignal: Boolean(options.signal) });',
    '  record();',
    "  const body = Buffer.from(scenario.bodyBase64, 'base64');",
    "  if (scenario.mode === 'valid') {",
    "    if (calls.length === 1) return redirect(301, '/compiler/one', 'redirect-1');",
    "    if (calls.length === 2) return redirect(302, 'two', 'redirect-2');",
    "    if (calls.length === 3) return redirect(303, 'https://repo1.maven.org/compiler/three', 'redirect-3');",
    "    if (calls.length === 4) return redirect(307, '/compiler/four', 'redirect-4');",
    "    if (calls.length === 5) return redirect(308, 'final.tgz', 'redirect-5');",
    "    if (calls.length === 6) return terminal(body, { headers: { 'content-length': String(body.length) } });",
    "    throw new Error('Unexpected request after the valid redirect chain.');",
    '  }',
    "  if (scenario.mode === 'missing') return redirect(302, undefined, 'redirect-1');",
    "  if (scenario.mode === 'excess') {",
    "    return redirect(302, '/compiler/hop-' + calls.length, 'redirect-' + calls.length);",
    '  }',
    "  if (scenario.mode === 'http-error') return terminal(body, { status: scenario.status, linger: true });",
    "  if (scenario.mode === 'content-length') {",
    "    return terminal(body, { headers: { 'content-length': String(scenario.contentLength) }, linger: true });",
    '  }',
    "  if (scenario.mode === 'too-long') return terminal(Buffer.concat([body, Buffer.from('x')]), { linger: true });",
    "  if (scenario.mode === 'short') {",
    "    if (calls.length === 1) return redirect(303, '/compiler/short-final', 'redirect-1');",
    "    return terminal(body.subarray(0, body.length - 1), { headers: { 'content-length': String(body.length - 1) } });",
    '  }',
    "  return redirect(302, scenario.location, 'redirect-1');",
    '};',
    '',
  ].join('\n'));
  const redirectRecordPath = path.join(compilerInputRoot, 'redirect-record.json');
  const kotlinArchiveCache = path.join(kotlinCache, fixtureLock.kotlin.archiveName);
  const redirectLock = structuredClone(fixtureLock);
  redirectLock.kotlin.url = 'https://registry.npmjs.org/compiler/start';
  redirectLock.scala.files = redirectLock.scala.files.map((file) => ({
    ...file,
    url: `https://repo1.maven.org/compiler/${file.name}`,
  }));
  const runRedirectScenario = (scenario, existingContents = null) => {
    if (existingContents === null) {
      fs.rmSync(kotlinArchiveCache, { force: true });
    } else {
      fs.writeFileSync(kotlinArchiveCache, existingContents);
    }
    fs.rmSync(redirectRecordPath, { force: true });
    fs.writeFileSync(lockPath, `${JSON.stringify(redirectLock, null, 2)}\n`);
    const result = runPrepare({
      NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${redirectFetchPreload}`]
        .filter(Boolean)
        .join(' '),
      MODERN_JAVA_COMPILER_REDIRECT_SCENARIO: JSON.stringify({
        ...scenario,
        bodyBase64: fs.readFileSync(kotlinArchiveSource).toString('base64'),
      }),
      MODERN_JAVA_COMPILER_REDIRECT_RECORD: redirectRecordPath,
    }, false);
    const record = fs.existsSync(redirectRecordPath)
      ? JSON.parse(fs.readFileSync(redirectRecordPath, 'utf8'))
      : { calls: [], cancellations: [], sameSignal: false };
    return { result, record };
  };

  const validRedirect = runRedirectScenario({ mode: 'valid' });
  if (
    validRedirect.result.status !== 0 ||
    sha256(fs.readFileSync(kotlinArchiveCache)) !== fixtureLock.kotlin.sha256 ||
    JSON.stringify(validRedirect.record.calls.map((call) => call.url)) !== JSON.stringify([
      'https://registry.npmjs.org/compiler/start',
      'https://registry.npmjs.org/compiler/one',
      'https://registry.npmjs.org/compiler/two',
      'https://repo1.maven.org/compiler/three',
      'https://repo1.maven.org/compiler/four',
      'https://repo1.maven.org/compiler/final.tgz',
    ]) ||
    validRedirect.record.calls.some((call) => call.redirect !== 'manual' || !call.hasSignal) ||
    !validRedirect.record.sameSignal ||
    JSON.stringify(validRedirect.record.cancellations) !==
      JSON.stringify(['redirect-1', 'redirect-2', 'redirect-3', 'redirect-4', 'redirect-5'])
  ) {
    throw new Error(
      `Approved compiler redirects must share one manual download chain:\n` +
      `${validRedirect.result.stderr}`
    );
  }

  for (const rejectedRedirect of [
    {
      label: 'unapproved host',
      mode: 'location',
      location: 'https://example.invalid/compiler.tgz',
      expectedMessage: 'must use an approved HTTPS compiler repository',
    },
    {
      label: 'non-HTTPS URL',
      mode: 'location',
      location: 'http://registry.npmjs.org/compiler.tgz',
      expectedMessage: 'must use an approved HTTPS compiler repository',
    },
    {
      label: 'missing Location',
      mode: 'missing',
      expectedMessage: 'redirect is missing a Location header',
    },
    {
      label: 'malformed Location',
      mode: 'location',
      location: 'https://[invalid',
      expectedMessage: 'redirect has an invalid Location header',
    },
  ]) {
    const { result, record } = runRedirectScenario(rejectedRedirect);
    if (
      result.status === 0 ||
      !result.stderr.includes(rejectedRedirect.expectedMessage) ||
      record.calls.length !== 1 ||
      record.calls[0].redirect !== 'manual' ||
      !record.calls[0].hasSignal ||
      !record.sameSignal ||
      JSON.stringify(record.cancellations) !== JSON.stringify(['redirect-1']) ||
      fs.existsSync(kotlinArchiveCache)
    ) {
      throw new Error(
        `Compiler input ${rejectedRedirect.label} redirect must fail before a destination request:\n` +
        `${result.stderr}`
      );
    }
  }

  const excessiveRedirect = runRedirectScenario({ mode: 'excess' });
  if (
    excessiveRedirect.result.status === 0 ||
    !excessiveRedirect.result.stderr.includes('exceeded 5 redirects') ||
    excessiveRedirect.record.calls.length !== 6 ||
    excessiveRedirect.record.calls.some((call) => call.redirect !== 'manual' || !call.hasSignal) ||
    !excessiveRedirect.record.sameSignal ||
    JSON.stringify(excessiveRedirect.record.cancellations) !== JSON.stringify([
      'redirect-1',
      'redirect-2',
      'redirect-3',
      'redirect-4',
      'redirect-5',
      'redirect-6',
    ]) ||
    fs.existsSync(kotlinArchiveCache)
  ) {
    throw new Error(
      `Compiler input downloads must stop after five redirects:\n` +
      `${excessiveRedirect.result.stderr}`
    );
  }

  const previousInvalidArchive = Buffer.from('previous invalid compiler archive\n');
  const assertTerminalDownloadFailure = ({
    label,
    scenario,
    expectedMessage,
    expectedCalls,
    expectedCancellations,
  }) => {
    const { result, record } = runRedirectScenario(scenario, previousInvalidArchive);
    if (
      result.status === 0 ||
      !result.stderr.includes(expectedMessage) ||
      record.calls.length !== expectedCalls ||
      record.calls.some((call) => call.redirect !== 'manual' || !call.hasSignal) ||
      !record.sameSignal ||
      JSON.stringify(record.cancellations) !== JSON.stringify(expectedCancellations) ||
      !fs.readFileSync(kotlinArchiveCache).equals(previousInvalidArchive) ||
      fs.readdirSync(kotlinCache).some((name) => name.includes('.download-'))
    ) {
      throw new Error(
        `${label} must fail closed, cancel unread bodies, and preserve the prior cache target:\n` +
        `${result.stderr}`
      );
    }
  };

  for (const status of [300, 503]) {
    assertTerminalDownloadFailure({
      label: `HTTP ${status} compiler input response`,
      scenario: { mode: 'http-error', status },
      expectedMessage: `HTTP ${status}`,
      expectedCalls: 1,
      expectedCancellations: ['terminal'],
    });
  }
  assertTerminalDownloadFailure({
    label: 'Oversized Content-Length compiler input response',
    scenario: { mode: 'content-length', contentLength: fixtureLock.kotlin.size + 1 },
    expectedMessage: `Content-Length exceeds locked size ${fixtureLock.kotlin.size} bytes`,
    expectedCalls: 1,
    expectedCancellations: ['terminal'],
  });
  assertTerminalDownloadFailure({
    label: 'Absolutely oversized Content-Length compiler input response',
    scenario: { mode: 'content-length', contentLength: 128 * 1024 * 1024 + 1 },
    expectedMessage: 'Content-Length exceeds the 128 MiB compiler input limit',
    expectedCalls: 1,
    expectedCancellations: ['terminal'],
  });
  assertTerminalDownloadFailure({
    label: 'Metered oversized compiler input response',
    scenario: { mode: 'too-long' },
    expectedMessage: `exceeds locked size ${fixtureLock.kotlin.size} bytes`,
    expectedCalls: 1,
    expectedCancellations: ['terminal'],
  });
  assertTerminalDownloadFailure({
    label: 'Redirected short compiler input response',
    scenario: { mode: 'short' },
    expectedMessage: `size mismatch: expected ${fixtureLock.kotlin.size} bytes, got ${fixtureLock.kotlin.size - 1}`,
    expectedCalls: 2,
    expectedCancellations: ['redirect-1'],
  });
  fs.writeFileSync(lockPath, `${JSON.stringify(fixtureLock, null, 2)}\n`);

  const oversizedScalaLock = structuredClone(fixtureLock);
  oversizedScalaLock.scala.files.push({
    name: 'scala-extra-9.9.9.jar',
    url: pathToFileURL(path.join(sourceRoot, 'scala-compiler-9.9.9.jar')).href,
    sha256: sha256(fs.readFileSync(path.join(sourceRoot, 'scala-compiler-9.9.9.jar'))),
  });
  fs.writeFileSync(lockPath, `${JSON.stringify(oversizedScalaLock, null, 2)}\n`);
  const oversizedScalaPrepare = runPrepare();
  if (
    oversizedScalaPrepare.status === 0 ||
    !oversizedScalaPrepare.stderr.includes('Scala compiler lock metadata is invalid')
  ) {
    throw new Error(
      `Compiler input preparation must reject a sixth Scala JAR:\n${oversizedScalaPrepare.stderr}`
    );
  }
  fs.writeFileSync(lockPath, `${JSON.stringify(fixtureLock, null, 2)}\n`);

  const unsafeArchiveEntries = [
    {
      label: 'symbolic link',
      name: 'unsafe-symlink.jar',
      create: (entryPath) => fs.symlinkSync('kotlin-compiler.jar', entryPath),
    },
    {
      label: 'hard link',
      name: 'unsafe-hardlink.jar',
      create: (entryPath) => fs.linkSync(path.join(kotlinPackageRoot, 'kotlin-compiler.jar'), entryPath),
    },
    {
      label: 'special device',
      name: 'unsafe-special.jar',
      create: (entryPath) => {
        const fifoResult = spawnSync('mkfifo', [entryPath], { encoding: 'utf8' });
        if (fifoResult.error || fifoResult.status !== 0) {
          throw new Error(`Unable to create compiler archive FIFO fixture: ${fifoResult.stderr}`);
        }
      },
    },
  ];
  for (const unsafeEntry of unsafeArchiveEntries) {
    const entryPath = path.join(kotlinPackageRoot, unsafeEntry.name);
    const unsafeArchive = path.join(sourceRoot, `${unsafeEntry.name}.tgz`);
    unsafeEntry.create(entryPath);
    const unsafeTarResult = spawnSync(
      'tar',
      ['--create', '--gzip', '--file', unsafeArchive, '--directory', sourceRoot, 'package'],
      { encoding: 'utf8' }
    );
    fs.unlinkSync(entryPath);
    if (unsafeTarResult.error || unsafeTarResult.status !== 0) {
      throw new Error(`Unable to create unsafe compiler archive fixture: ${unsafeTarResult.stderr}`);
    }
    const unsafeLock = structuredClone(fixtureLock);
    unsafeLock.kotlin.url = pathToFileURL(unsafeArchive).href;
    unsafeLock.kotlin.sha256 = sha256(fs.readFileSync(unsafeArchive));
    unsafeLock.kotlin.size = fs.statSync(unsafeArchive).size;
    fs.writeFileSync(lockPath, `${JSON.stringify(unsafeLock, null, 2)}\n`);
    fs.writeFileSync(
      path.join(kotlinCache, 'kotlin-compiler-9.9.9', 'package', 'lib', 'kotlin-compiler.jar'),
      'force archive extraction\n'
    );
    const unsafePrepare = runPrepare();
    if (
      unsafePrepare.status === 0 ||
      !unsafePrepare.stderr.includes('unsupported link or device entry type')
    ) {
      throw new Error(
        `Kotlin archive ${unsafeEntry.label} should be rejected before extraction:\n` +
        unsafePrepare.stderr
      );
    }
  }
} finally {
  fs.rmSync(compilerInputRoot, { recursive: true, force: true });
}

const shardRunnerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-modern-shard-runner-'));
try {
  const shardRunnerCi = path.join(shardRunnerRoot, 'ci');
  const orderPath = path.join(shardRunnerRoot, 'order.txt');
  fs.mkdirSync(shardRunnerCi, { recursive: true });
  const timedScript = (prefix, body) => `#!/usr/bin/env bash
set -euo pipefail
compile_timeout="\${${prefix}_COMPILE_TIMEOUT_SECONDS:-1}"
run_timeout="\${${prefix}_RUN_TIMEOUT_SECONDS:-1}"
kill_after="\${${prefix}_KILL_AFTER_SECONDS:-1}"
timeout -k "\${kill_after}s" -s INT "\${compile_timeout}s" true
timeout -k "\${kill_after}s" -s INT "\${run_timeout}s" true
${body}
`;
  fs.writeFileSync(
    path.join(shardRunnerCi, 'kotlin_first_smoke.sh'),
    timedScript('KOTLIN_FIRST', 'printf "first\\n" >> "$SHARD_ORDER_FILE"')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'scala_second_smoke.sh'),
    timedScript('SCALA_SECOND', 'printf "second\\n" >> "$SHARD_ORDER_FILE"')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'clojure_gate_smoke.sh'),
    timedScript('CLOJURE_GATE', 'printf "clojure\\n" >> "$SHARD_ORDER_FILE"')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'groovy_gate_smoke.sh'),
    timedScript('GROOVY_GATE', 'printf "groovy\\n" >> "$SHARD_ORDER_FILE"')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'jruby_gate_smoke.sh'),
    timedScript('JRUBY_GATE', 'printf "jruby\\n" >> "$SHARD_ORDER_FILE"')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'kotlin_timeout_smoke.sh'),
    timedScript(
      'KOTLIN_TIMEOUT',
      '( trap "" INT TERM; sleep 4; printf "leaked\\n" >> "$SHARD_LEAK_FILE" ) &\nwait'
    )
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'kotlin_mutate_smoke.sh'),
    timedScript('KOTLIN_MUTATE', 'printf "mutated\\n" > "$SHARD_EXTRA_KOTLIN_JAR"')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'kotlin_quick_timeout_smoke.sh'),
    timedScript('KOTLIN_QUICK_TIMEOUT', 'sleep 4')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'kotlin_interrupt_smoke.sh'),
    timedScript('KOTLIN_INTERRUPT', 'sleep 10')
  );
  fs.writeFileSync(
    path.join(shardRunnerCi, 'scala_inventory_mutate_smoke.sh'),
    timedScript(
      'SCALA_INVENTORY_MUTATE',
      'printf "unlocked\\n" > "$SHARD_SCALA_CACHE/scala-unlocked.jar"'
    )
  );
  const shardRunnerManifest = path.join(shardRunnerCi, 'manifest.json');
  fs.writeFileSync(
    shardRunnerManifest,
    JSON.stringify({
      schemaVersion: 1,
      shards: [{
        id: 'compiler-01',
        scripts: ['ci/kotlin_first_smoke.sh', 'ci/scala_second_smoke.sh'],
      }, {
        id: 'compiler-02',
        scripts: ['ci/kotlin_timeout_smoke.sh'],
      }, {
        id: 'compiler-03',
        scripts: ['ci/kotlin_mutate_smoke.sh'],
      }, {
        id: 'compiler-04',
        scripts: ['ci/kotlin_quick_timeout_smoke.sh'],
      }, {
        id: 'compiler-05',
        scripts: ['ci/kotlin_interrupt_smoke.sh'],
      }, {
        id: 'compiler-06',
        scripts: ['ci/scala_inventory_mutate_smoke.sh'],
      }, {
        id: 'compiler-07',
        scripts: ['ci/clojure_gate_smoke.sh', 'ci/groovy_gate_smoke.sh', 'ci/jruby_gate_smoke.sh'],
      }],
    })
  );
  const compilerLockPath = path.join(shardRunnerCi, 'compiler-inputs.lock');
  const compilerInputNames = {
    KOTLIN_COMPILER_JAR: ['kotlin', 'kotlin-compiler.jar'],
    KOTLIN_STDLIB_JAR: ['kotlin', 'kotlin-stdlib.jar'],
    KOTLIN_REFLECT_JAR: ['kotlin', 'kotlin-reflect.jar'],
    SCALA_COMPILER_JAR: ['scala', 'scala-compiler-9.9.9.jar'],
    SCALA_LIBRARY_JAR: ['scala', 'scala-library-9.9.9.jar'],
    SCALA_REFLECT_JAR: ['scala', 'scala-reflect-9.9.9.jar'],
    SCALA_DIFF_UTILS_JAR: ['scala', 'java-diff-utils-4.16.jar'],
    SCALA_JLINE_JAR: ['scala', 'jline-3.29.0-jdk8.jar'],
  };
  const compilerEnvironment = {};
  for (const [name, [language, filename]] of Object.entries(compilerInputNames)) {
    const inputPath = path.join(shardRunnerRoot, 'build', 'compiler-inputs', language, filename);
    fs.mkdirSync(path.dirname(inputPath), { recursive: true });
    fs.writeFileSync(inputPath, name);
    compilerEnvironment[name] = inputPath;
  }
  const extraKotlinInput = path.join(
    shardRunnerRoot,
    'build',
    'compiler-inputs',
    'kotlin',
    'kotlin-extra.jar'
  );
  fs.writeFileSync(extraKotlinInput, 'KOTLIN_EXTRA_JAR');
  const compilerLock = {
    kotlin: {
      jars: Object.fromEntries(
        [
          ['package/lib/kotlin-compiler.jar', compilerEnvironment.KOTLIN_COMPILER_JAR],
          ['package/lib/kotlin-extra.jar', extraKotlinInput],
          ['package/lib/kotlin-reflect.jar', compilerEnvironment.KOTLIN_REFLECT_JAR],
          ['package/lib/kotlin-stdlib.jar', compilerEnvironment.KOTLIN_STDLIB_JAR],
        ].map(([name, inputPath]) => [name, sha256(fs.readFileSync(inputPath))])
      ),
    },
    scala: {
      version: '9.9.9',
      files: Object.entries(compilerInputNames)
        .filter(([name]) => name.startsWith('SCALA_'))
        .map(([, [, filename]]) => ({
          name: filename,
          sha256: sha256(fs.readFileSync(path.join(
            shardRunnerRoot,
            'build',
            'compiler-inputs',
            'scala',
            filename
          ))),
        })),
    },
  };
  fs.writeFileSync(compilerLockPath, JSON.stringify(compilerLock));
  const compilerMarkerPath = path.join(shardRunnerRoot, 'build', 'compiler-marker.json');
  fs.writeFileSync(
    compilerMarkerPath,
    JSON.stringify({
      schemaVersion: 1,
      lockSha256: sha256(fs.readFileSync(compilerLockPath)),
      environment: compilerEnvironment,
      environmentSha256: Object.fromEntries(
        Object.entries(compilerEnvironment).map(([name, inputPath]) => [
          name,
          sha256(fs.readFileSync(inputPath)),
        ])
      ),
    })
  );
  const runnerEnvironment = {
    ...process.env,
    MODERN_JAVA_SHARD_REPO_ROOT: shardRunnerRoot,
    MODERN_JAVA_SHARD_MANIFEST_PATH: shardRunnerManifest,
    MODERN_JAVA_COMPILER_INPUT_LOCK_PATH: compilerLockPath,
    MODERN_JAVA_COMPILER_INPUT_MARKER_PATH: compilerMarkerPath,
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '2',
  };
  const result = spawnSync(process.execPath, [shardRunnerPath, 'compiler-01'], {
    encoding: 'utf8',
    env: {
      ...runnerEnvironment,
      SHARD_ORDER_FILE: orderPath,
    },
  });
  if (result.status !== 0 || fs.readFileSync(orderPath, 'utf8') !== 'first\nsecond\n') {
    throw new Error(`Compiler shard runner must execute manifest scripts sequentially:\n${result.stderr}`);
  }
  const passedLedger = JSON.parse(
    fs.readFileSync(
      path.join(
        shardRunnerRoot,
        'build',
        'compiler-smoke-results',
        'compiler-smoke-42-2-compiler-01.json'
      ),
      'utf8'
    )
  );
  if (
    passedLedger.status !== 'passed' ||
    passedLedger.compilerInputLockSha256 !== sha256(fs.readFileSync(compilerLockPath)) ||
    passedLedger.scripts.some((script) => script.status !== 'passed')
  ) {
    throw new Error('Compiler shard runner must write a passing per-script result ledger.');
  }

  const languageResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-07'], {
    encoding: 'utf8',
    env: { ...runnerEnvironment, SHARD_ORDER_FILE: orderPath },
  });
  if (
    languageResult.status !== 0 ||
    fs.readFileSync(orderPath, 'utf8') !== 'first\nsecond\nclojure\ngroovy\njruby\n'
  ) {
    throw new Error(`Compiler shard runner must accept Clojure, Groovy, and JRuby scripts:\n${languageResult.stderr}`);
  }

  const compilerMarker = JSON.parse(fs.readFileSync(compilerMarkerPath, 'utf8'));
  const tamperedInput = compilerEnvironment.KOTLIN_COMPILER_JAR;
  const originalInput = fs.readFileSync(tamperedInput);
  fs.writeFileSync(tamperedInput, 'changed after compiler input preparation\n');
  const tamperedResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-01'], {
    encoding: 'utf8',
    env: { ...runnerEnvironment, SHARD_ORDER_FILE: orderPath },
  });
  fs.writeFileSync(tamperedInput, originalInput);
  if (
    tamperedResult.status === 0 ||
    !tamperedResult.stderr.includes('SHA-256 changed after preparation')
  ) {
    throw new Error(`Compiler shard runner must rehash prepared inputs:\n${tamperedResult.stderr}`);
  }

  const escapedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-escaped-compiler-input-'));
  try {
    const escapedInput = path.join(escapedRoot, 'compiler.jar');
    fs.writeFileSync(escapedInput, fs.readFileSync(compilerEnvironment.KOTLIN_COMPILER_JAR));
    const linkPath = path.join(shardRunnerRoot, 'build', 'escaped-compiler-inputs');
    fs.symlinkSync(escapedRoot, linkPath, 'dir');
    compilerMarker.environment.KOTLIN_COMPILER_JAR = path.join(linkPath, 'compiler.jar');
    fs.writeFileSync(compilerMarkerPath, JSON.stringify(compilerMarker));
    const escapedResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-01'], {
      encoding: 'utf8',
      env: { ...runnerEnvironment, SHARD_ORDER_FILE: orderPath },
    });
    if (
      escapedResult.status === 0 ||
      !escapedResult.stderr.includes('escapes the checkout through a symbolic link')
    ) {
      throw new Error(`Compiler shard runner must reject escaping input paths:\n${escapedResult.stderr}`);
    }
    fs.unlinkSync(linkPath);
  } finally {
    fs.rmSync(escapedRoot, { recursive: true, force: true });
    fs.writeFileSync(compilerMarkerPath, JSON.stringify({
      ...compilerMarker,
      environment: compilerEnvironment,
      environmentSha256: Object.fromEntries(
        Object.entries(compilerEnvironment).map(([name, inputPath]) => [
          name,
          sha256(fs.readFileSync(inputPath)),
        ])
      ),
    }));
  }

  const originalExtraKotlinInput = fs.readFileSync(extraKotlinInput);
  const mutationResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-03'], {
    encoding: 'utf8',
    env: {
      ...runnerEnvironment,
      SHARD_EXTRA_KOTLIN_JAR: extraKotlinInput,
    },
  });
  fs.writeFileSync(extraKotlinInput, originalExtraKotlinInput);
  if (
    mutationResult.status === 0 ||
    !mutationResult.stderr.includes('stopped after a failed compiler smoke')
  ) {
    throw new Error(`Compiler shard runner must detect post-script input mutation:\n${mutationResult.stderr}`);
  }
  const mutationLedger = JSON.parse(fs.readFileSync(path.join(
    shardRunnerRoot,
    'build',
    'compiler-smoke-results',
    'compiler-smoke-42-2-compiler-03.json'
  ), 'utf8'));
  if (
    mutationLedger.status !== 'failed' ||
    !mutationLedger.scripts[0]?.compilerInputIntegrityError?.includes('SHA-256 changed after preparation')
  ) {
    throw new Error('Compiler shard ledger must record post-script compiler input corruption.');
  }

  const scalaCacheDirectory = path.dirname(compilerEnvironment.SCALA_COMPILER_JAR);
  const unlockedScalaInput = path.join(scalaCacheDirectory, 'scala-unlocked.jar');
  const scalaMutationResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-06'], {
    encoding: 'utf8',
    env: {
      ...runnerEnvironment,
      SHARD_SCALA_CACHE: scalaCacheDirectory,
    },
  });
  fs.rmSync(unlockedScalaInput, { force: true });
  if (
    scalaMutationResult.status === 0 ||
    !scalaMutationResult.stderr.includes('stopped after a failed compiler smoke')
  ) {
    throw new Error(
      `Compiler shard runner must detect post-script Scala inventory mutation:\n${scalaMutationResult.stderr}`
    );
  }
  const scalaMutationLedger = JSON.parse(fs.readFileSync(path.join(
    shardRunnerRoot,
    'build',
    'compiler-smoke-results',
    'compiler-smoke-42-2-compiler-06.json'
  ), 'utf8'));
  if (
    scalaMutationLedger.status !== 'failed' ||
    !scalaMutationLedger.scripts[0]?.compilerInputIntegrityError?.includes(
      'Scala compiler cache JAR inventory changed'
    )
  ) {
    throw new Error('Compiler shard ledger must record post-script Scala inventory corruption.');
  }

  const quickTimeoutStarted = Date.now();
  const quickTimeoutResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-04'], {
    encoding: 'utf8',
    env: {
      ...runnerEnvironment,
      MODERN_JAVA_SHARD_OUTER_TIMEOUT_SECONDS: '1',
      MODERN_JAVA_SHARD_KILL_GRACE_SECONDS: '30',
    },
    timeout: 8_000,
  });
  if (
    quickTimeoutResult.error?.code === 'ETIMEDOUT' ||
    quickTimeoutResult.status === 0 ||
    Date.now() - quickTimeoutStarted >= 8_000
  ) {
    throw new Error(
      `Compiler shard runner retained a stale forced-kill timer after child close:\n${quickTimeoutResult.stderr}`
    );
  }

  const interruptedStarted = Date.now();
  const interruptedResult = spawnSync(
    'timeout',
    ['-k', '8s', '-s', 'TERM', '1s', process.execPath, shardRunnerPath, 'compiler-05'],
    {
      encoding: 'utf8',
      env: runnerEnvironment,
      timeout: 10_000,
    }
  );
  if (
    interruptedResult.error?.code === 'ETIMEDOUT' ||
    Date.now() - interruptedStarted >= 8_000 ||
    !interruptedResult.stderr.includes('interrupted compiler smoke')
  ) {
    throw new Error(
      `Compiler shard runner retained a stale signal kill timer after child close:\n${interruptedResult.stderr}`
    );
  }

  const leakPath = path.join(shardRunnerRoot, 'leaked.txt');
  const timeoutResult = spawnSync(process.execPath, [shardRunnerPath, 'compiler-02'], {
    encoding: 'utf8',
    env: {
      ...runnerEnvironment,
      SHARD_LEAK_FILE: leakPath,
      MODERN_JAVA_SHARD_OUTER_TIMEOUT_SECONDS: '1',
      MODERN_JAVA_SHARD_KILL_GRACE_SECONDS: '1',
    },
    timeout: 10_000,
  });
  if (timeoutResult.status === 0 || !timeoutResult.stderr.includes('timeout compiler smoke')) {
    throw new Error(`Compiler shard outer timeout must fail the shard:\n${timeoutResult.stderr}`);
  }
  spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 4500)']);
  if (fs.existsSync(leakPath)) {
    throw new Error('Compiler shard outer timeout must terminate the entire descendant process group.');
  }
  const timeoutLedger = JSON.parse(
    fs.readFileSync(
      path.join(
        shardRunnerRoot,
        'build',
        'compiler-smoke-results',
        'compiler-smoke-42-2-compiler-02.json'
      ),
      'utf8'
    )
  );
  if (timeoutLedger.status !== 'timeout' || timeoutLedger.scripts[0]?.status !== 'timeout') {
    throw new Error('Compiler shard runner must record outer timeout results in its ledger.');
  }
} finally {
  fs.rmSync(shardRunnerRoot, { recursive: true, force: true });
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function runArtifactTool(args, options = {}) {
  return spawnSync(
    process.execPath,
    [...(options.nodeArguments || []), artifactToolPath, ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, ...(options.env || {}) },
    }
  );
}

function expectArtifactFailure(label, args, expectedMessage) {
  const result = runArtifactTool(args);
  if (result.status === 0 || !result.stderr.includes(expectedMessage)) {
    throw new Error(
      `${label} should fail with ${JSON.stringify(expectedMessage)}:\n${result.stdout}\n${result.stderr}`
    );
  }
}

function writeArtifactFixture(root) {
  const files = new Map([
    [
      'build/release-cli/console/runner.js',
      "if (process.argv.includes('-help')) { console.log('Usage: fixture'); } else { process.exitCode = 1; }\n",
    ],
    ['build/release-cli/console/test_runner.js', 'test runner\n'],
    [
      'build/release-cli/src/doppiojvm.js',
      'module.exports = { Testing: {}, VM: {}, Heap: {}, Debug: {} };\n',
    ],
    [
      'build/release-cli/src/jvm.js',
      "class JVM { static getJDKInfo() { return { classpath: ['lib/rt.jar'] }; } } exports.default = JVM;\n",
    ],
    ['build/release-cli/src/natives/java_lang.js', 'native\n'],
    ['build/modern-bootstrap-overlay/modern-bootstrap.jar', 'overlay\n'],
    ['vendor/java_home/jdk.json', '{}\n'],
    ['vendor/java_home/lib/doppio.jar', 'doppio\n'],
    ['vendor/java_home/lib/rt.jar', 'runtime\n'],
  ]);
  for (const [relativePath, contents] of files) {
    const absolutePath = path.join(root, ...relativePath.split('/'));
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, contents);
  }
  fs.mkdirSync(path.join(root, 'ci'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ci', 'modern_java_smoke_shards.json'), '{"fixture":true}\n');
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"doppiojvm","version":"0.0.0"}\n');
  for (const args of [
    ['init', '-q'],
    ['config', 'user.name', 'Doppio CI'],
    ['config', 'user.email', 'doppio-ci@example.invalid'],
    ['add', '.'],
    ['commit', '-q', '-m', 'test fixture'],
  ]) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      throw new Error(`Unable to initialize artifact test checkout: ${result.stderr}`);
    }
  }
  return spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
}

function rewriteTarHeader(archivePath, mutateHeader) {
  const archive = fs.readFileSync(archivePath);
  const header = archive.subarray(0, 512);
  mutateHeader(header);
  header.fill(32, 148, 156);
  let checksum = 0;
  for (const byte of header) {
    checksum += byte;
  }
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  fs.writeFileSync(archivePath, archive);
  return sha256(archive);
}

const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-modern-artifact-test-'));
try {
  const commitSha = writeArtifactFixture(artifactRoot);
  const runId = '123456';
  const runAttempt = '3';
  const artifactName = `modern-java-runtime-${runId}-${runAttempt}-${commitSha.slice(0, 12)}.tar`;
  const outputOne = path.join(artifactRoot, 'artifacts-one');
  const outputTwo = path.join(artifactRoot, 'artifacts-two');
  const archiveOne = path.join(outputOne, artifactName);
  const archiveTwo = path.join(outputTwo, artifactName);
  const githubOutputPath = path.join(artifactRoot, 'create.outputs');
  const createArguments = [
    'create',
    '--repo-root', artifactRoot,
    '--manifest', 'ci/modern_java_smoke_shards.json',
    '--commit', commitSha,
    '--run-id', runId,
    '--run-attempt', runAttempt,
  ];
  expectArtifactFailure(
    'wrong checkout HEAD provenance',
    [
      ...createArguments.slice(0, createArguments.indexOf('--commit') + 1),
      'b'.repeat(40),
      '--run-id', runId,
      '--run-attempt', runAttempt,
      '--output-dir', path.join(artifactRoot, 'wrong-head'),
    ],
    'does not match checkout HEAD'
  );
  for (const [index, outputDirectory] of [outputOne, outputTwo].entries()) {
    const result = runArtifactTool([
      ...createArguments,
      '--output-dir', outputDirectory,
      ...(index === 0 ? ['--github-output', githubOutputPath] : []),
    ]);
    if (result.status !== 0) {
      throw new Error(`Artifact creation should pass:\n${result.stderr}`);
    }
  }
  const archiveSha = sha256(fs.readFileSync(archiveOne));
  if (archiveSha !== sha256(fs.readFileSync(archiveTwo))) {
    throw new Error('Runtime artifacts created from identical inputs must be byte-for-byte deterministic.');
  }
  const githubOutputs = fs.readFileSync(githubOutputPath, 'utf8');
  if (
    !githubOutputs.includes(`artifact_name=${artifactName}\n`) ||
    !githubOutputs.includes(`sha256=${archiveSha}\n`) ||
    !githubOutputs.includes(`run_id=${runId}\n`) ||
    !githubOutputs.includes(`run_attempt=${runAttempt}\n`)
  ) {
    throw new Error('Runtime artifact create must publish its filename, SHA-256, and producer run identity.');
  }

  const verifyArguments = [
    'verify',
    '--repo-root', artifactRoot,
    '--manifest', 'ci/modern_java_smoke_shards.json',
    '--archive', archiveOne,
    '--sha256', archiveSha,
    '--commit', commitSha,
    '--run-id', runId,
    '--run-attempt', runAttempt,
    '--artifact-name', artifactName,
  ];
  const wrongAttempt = '4';
  const wrongAttemptName = `modern-java-runtime-${runId}-${wrongAttempt}-${commitSha.slice(0, 12)}.tar`;
  const wrongAttemptPath = path.join(artifactRoot, 'wrong-attempt', wrongAttemptName);
  fs.mkdirSync(path.dirname(wrongAttemptPath), { recursive: true });
  fs.copyFileSync(archiveOne, wrongAttemptPath);
  expectArtifactFailure(
    'wrong producer attempt provenance',
    [
      'verify',
      '--repo-root', artifactRoot,
      '--manifest', 'ci/modern_java_smoke_shards.json',
      '--archive', wrongAttemptPath,
      '--sha256', archiveSha,
      '--commit', commitSha,
      '--run-id', runId,
      '--run-attempt', wrongAttempt,
      '--artifact-name', wrongAttemptName,
      '--extract-root', artifactRoot,
    ],
    'provenance does not match'
  );
  expectArtifactFailure(
    'wrong extraction root',
    [...verifyArguments, '--extract-root', path.join(artifactRoot, 'wrong-root')],
    'must exactly match the verified repository root'
  );

  const sourceRunnerPath = path.join(artifactRoot, 'build', 'release-cli', 'console', 'runner.js');
  const sourceRunner = fs.readFileSync(sourceRunnerPath, 'utf8');
  const sourceVerifyArguments = ['verify-source', ...verifyArguments.slice(1)];
  const sourceVerifyResult = runArtifactTool(sourceVerifyArguments);
  if (sourceVerifyResult.status !== 0) {
    throw new Error(`Unchanged source snapshot verification should pass:\n${sourceVerifyResult.stderr}`);
  }
  fs.writeFileSync(sourceRunnerPath, `${sourceRunner}changed after bundle\n`);
  expectArtifactFailure(
    'post-bundle source mutation',
    sourceVerifyArguments,
    'source snapshot changed after bundling'
  );
  fs.writeFileSync(sourceRunnerPath, sourceRunner);

  const replacementRunner = `${sourceRunner}replacement archive bytes\n`;
  fs.writeFileSync(sourceRunnerPath, replacementRunner);
  const replacementDirectory = path.join(artifactRoot, 'boundary-replacement');
  const replacementCreateResult = runArtifactTool([
    ...createArguments,
    '--output-dir', replacementDirectory,
  ]);
  fs.writeFileSync(sourceRunnerPath, sourceRunner);
  if (replacementCreateResult.status !== 0) {
    throw new Error(
      `Unable to create pathname-replacement artifact:\n${replacementCreateResult.stderr}`
    );
  }

  const boundaryDirectory = path.join(artifactRoot, 'boundary-original');
  const boundaryArchive = path.join(boundaryDirectory, artifactName);
  const replacementArchive = path.join(replacementDirectory, artifactName);
  const replacementSha = sha256(fs.readFileSync(replacementArchive));
  fs.mkdirSync(boundaryDirectory);
  fs.copyFileSync(archiveOne, boundaryArchive);
  const replacementMarker = path.join(artifactRoot, 'boundary-replaced');
  const replacementHook = path.join(artifactRoot, 'replace-after-digest.cjs');
  fs.writeFileSync(
    replacementHook,
    `'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const originalDigest = crypto.Hash.prototype.digest;
let replaced = false;
crypto.Hash.prototype.digest = function (...args) {
  const result = originalDigest.apply(this, args);
  if (!replaced) {
    replaced = true;
    fs.renameSync(process.env.DOPPIO_TEST_REPLACEMENT_ARCHIVE, process.env.DOPPIO_TEST_ARCHIVE_PATH);
    fs.writeFileSync(process.env.DOPPIO_TEST_REPLACEMENT_MARKER, 'replaced\\n');
  }
  return result;
};
`
  );
  const boundaryVerifyArguments = [...verifyArguments, '--extract-root', artifactRoot];
  boundaryVerifyArguments[boundaryVerifyArguments.indexOf('--archive') + 1] = boundaryArchive;
  const boundaryVerifyResult = runArtifactTool(boundaryVerifyArguments, {
    nodeArguments: ['--require', replacementHook],
    env: {
      DOPPIO_TEST_ARCHIVE_PATH: boundaryArchive,
      DOPPIO_TEST_REPLACEMENT_ARCHIVE: replacementArchive,
      DOPPIO_TEST_REPLACEMENT_MARKER: replacementMarker,
    },
  });
  if (boundaryVerifyResult.status !== 0) {
    throw new Error(
      `Artifact verification should survive pathname replacement after hashing:\n` +
      `${boundaryVerifyResult.stderr}`
    );
  }
  if (
    !fs.existsSync(replacementMarker) ||
    sha256(fs.readFileSync(boundaryArchive)) !== replacementSha
  ) {
    throw new Error('Runtime artifact pathname replacement regression did not replace the archive.');
  }
  if (fs.readFileSync(sourceRunnerPath, 'utf8') !== sourceRunner) {
    throw new Error(
      'Runtime artifact verifier installed replacement pathname bytes under the original digest.'
    );
  }

  const escapedInstallRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-runtime-install-escape-'));
  const buildPath = path.join(artifactRoot, 'build');
  const savedBuildPath = path.join(artifactRoot, 'build-before-symlink-test');
  try {
    fs.writeFileSync(path.join(escapedInstallRoot, 'sentinel'), 'outside checkout\n');
    fs.renameSync(buildPath, savedBuildPath);
    fs.symlinkSync(escapedInstallRoot, buildPath, 'dir');
    expectArtifactFailure(
      'symbolic-link install parent',
      [...verifyArguments, '--extract-root', artifactRoot],
      'unsafe symbolic-link directory'
    );
    if (fs.readFileSync(path.join(escapedInstallRoot, 'sentinel'), 'utf8') !== 'outside checkout\n') {
      throw new Error('Runtime artifact verifier modified a symlinked directory outside the checkout.');
    }
  } finally {
    if (fs.lstatSync(buildPath).isSymbolicLink()) {
      fs.unlinkSync(buildPath);
    }
    fs.renameSync(savedBuildPath, buildPath);
    fs.rmSync(escapedInstallRoot, { recursive: true, force: true });
  }

  const verifyResult = runArtifactTool([...verifyArguments, '--extract-root', artifactRoot]);
  if (verifyResult.status !== 0) {
    throw new Error(`Artifact verification should pass:\n${verifyResult.stderr}`);
  }
  if (fs.readFileSync(path.join(artifactRoot, 'build', 'release-cli', 'console', 'runner.js'), 'utf8') !== sourceRunner) {
    throw new Error('Verified runtime runner contents were not installed.');
  }
  const vendorLink = path.join(artifactRoot, 'build', 'release-cli', 'vendor');
  if (!fs.lstatSync(vendorLink).isSymbolicLink() || fs.readlinkSync(vendorLink) !== '../../vendor') {
    throw new Error('Verifier must recreate only the checked relative vendor symlink.');
  }
  const installedMode = fs.statSync(
    path.join(artifactRoot, 'vendor', 'java_home', 'lib', 'rt.jar')
  ).mode & 0o777;
  if (installedMode !== 0o644) {
    throw new Error(`Verifier must normalize installed file modes to 0644, got ${installedMode.toString(8)}.`);
  }
  const selfTestResult = spawnSync(process.execPath, [runtimeSelfTestPath], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MODERN_JAVA_RUNTIME_SELF_TEST_REPO_ROOT: artifactRoot,
    },
  });
  if (selfTestResult.status !== 0) {
    throw new Error(`Installed runtime artifact self-test should pass:\n${selfTestResult.stderr}`);
  }

  const corruptedDirectory = path.join(artifactRoot, 'corrupted');
  fs.mkdirSync(corruptedDirectory);
  const corruptedArchive = path.join(corruptedDirectory, artifactName);
  const corrupted = fs.readFileSync(archiveOne);
  corrupted[corrupted.length - 1] ^= 1;
  fs.writeFileSync(corruptedArchive, corrupted);
  expectArtifactFailure(
    'transport integrity corruption',
    [
      ...verifyArguments.slice(0, verifyArguments.indexOf('--archive')),
      '--archive', corruptedArchive,
      '--sha256', archiveSha,
      '--commit', commitSha,
      '--run-id', runId,
      '--run-attempt', runAttempt,
      '--artifact-name', artifactName,
      '--extract-root', artifactRoot,
    ],
    'SHA-256 mismatch'
  );

  const unsafeDirectory = path.join(artifactRoot, 'unsafe');
  fs.mkdirSync(unsafeDirectory);
  const unsafeArchive = path.join(unsafeDirectory, artifactName);
  fs.copyFileSync(archiveOne, unsafeArchive);
  const unsafeSha = rewriteTarHeader(unsafeArchive, (header) => {
    header.fill(0, 0, 100);
    header.write('../escape', 0, 'ascii');
  });
  expectArtifactFailure(
    'unsafe archive path',
    [
      'verify',
      '--repo-root', artifactRoot,
      '--manifest', 'ci/modern_java_smoke_shards.json',
      '--archive', unsafeArchive,
      '--sha256', unsafeSha,
      '--commit', commitSha,
      '--run-id', runId,
      '--run-attempt', runAttempt,
      '--artifact-name', artifactName,
      '--extract-root', artifactRoot,
    ],
    'contains an unsafe path'
  );

  const symlinkDirectory = path.join(artifactRoot, 'symlink');
  fs.mkdirSync(symlinkDirectory);
  const symlinkArchive = path.join(symlinkDirectory, artifactName);
  fs.copyFileSync(archiveOne, symlinkArchive);
  const symlinkSha = rewriteTarHeader(symlinkArchive, (header) => {
    header[156] = '2'.charCodeAt(0);
  });
  expectArtifactFailure(
    'archived symbolic link',
    [
      'verify',
      '--repo-root', artifactRoot,
      '--manifest', 'ci/modern_java_smoke_shards.json',
      '--archive', symlinkArchive,
      '--sha256', symlinkSha,
      '--commit', commitSha,
      '--run-id', runId,
      '--run-attempt', runAttempt,
      '--artifact-name', artifactName,
      '--extract-root', artifactRoot,
    ],
    'may contain only regular files'
  );

  fs.writeFileSync(path.join(artifactRoot, 'ci', 'modern_java_smoke_shards.json'), '{"fixture":false}\n');
  expectArtifactFailure(
    'manifest provenance drift',
    [...verifyArguments, '--extract-root', artifactRoot],
    'does not match the checked-in shard manifest'
  );
} finally {
  fs.rmSync(artifactRoot, { recursive: true, force: true });
}

const partialAllocationBlock = realWorkflow.match(
  /      - name: Check partial multidimensional array allocation\n[\s\S]*?(?=      - name:|$)/)?.[0];
if (!partialAllocationBlock) throw new Error('Missing partial multidimensional allocation regression step.');
for (const replacement of ['echo allocation checked', partialMultianewarrayUnitCommand + ' --test-name-pattern=selected',
  partialMultianewarrayUnitCommand + '; exit 0', 'DOPPIO_VERIFY_SOURCE=1 ' + partialMultianewarrayUnitCommand])
  expectCheckerFailure('partial allocation regression command substitution: ' + replacement,
    {workflow:replaceRequired(realWorkflow, `run: ${partialMultianewarrayUnitCommand}\n`, `run: ${replacement}\n`)},
    'exact bounded, fail-closed baseline command or artifact contract');
expectCheckerFailure('unbounded partial allocation regression',
  {workflow:replaceRequired(realWorkflow, partialAllocationBlock,
    partialAllocationBlock.replace('timeout-minutes: 3', 'timeout-minutes: 1000'))},
  'exact bounded, fail-closed baseline command or artifact contract');
expectCheckerFailure('duplicate partial allocation regression command',
  {workflow:replaceRequired(realWorkflow, partialAllocationBlock,
    partialAllocationBlock + partialAllocationBlock.replace('Check partial multidimensional array allocation', 'Duplicate allocation regression'))},
  'execute partial multidimensional allocation command exactly once');

console.log('Modern Java workflow checker and runtime artifact tests passed.');
