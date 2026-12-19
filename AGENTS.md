# Engineering Principles: Performance, Efficiency & Reliability

Always prioritize **maximum performance, minimal overhead, and efficient resource utilization** across the entire system.

## 1. Code Efficiency

- Avoid unnecessary loops, iterations, function calls, variable declarations, object creation, imports, and computations.
- Minimize memory allocations, CPU usage, and redundant processing.
- Use efficient algorithms and data structures with optimal time and space complexity.
- Keep implementations simple, concise, and maintainable without sacrificing performance.

## 2. API Design

- Optimize for low latency, high throughput, and minimal processing overhead.
- Fetch and process only the data required for each request.
- Minimize serialization, network transfers, and redundant operations.
- Design APIs to be secure, reliable, scalable, and fault-tolerant.
- Provide clear interfaces, validation, error handling, and documentation.

## 3. Frontend Optimization

- Minimize unnecessary rendering, component updates, DOM manipulations, and reflows.
- Avoid redundant event listeners, handlers, and function executions.
- Fetch only the data required by the current view or operation.
- Minimize network requests and payload sizes.
- Use debouncing, throttling, and caching where they provide measurable benefits.

## 4. Database & Data Access Optimization

- Retrieve only the required columns, records, and fields.
- Minimize database queries, round trips, and redundant data retrieval.
- Optimize queries, indexes, and data access patterns for the expected workload.
- Minimize data transferred between the database, backend, and frontend.
- Avoid unnecessary object creation and processing in the data access layer.

## 5. Security, Reliability & Maintainability

- Follow secure coding practices and validate all untrusted inputs.
- Implement robust error handling and appropriate fault tolerance.
- Maintain clear separation of concerns without introducing unnecessary abstractions.
- Ensure compatibility, testability, and extensibility with minimal dependencies.
- Use automated tests and validation to verify correctness and performance.

## 6. Dependencies & Architecture

- Prefer native language and platform capabilities whenever practical.
- Avoid unnecessary libraries, frameworks, packages, modules, plugins, and extensions.
- Keep the architecture lightweight and modular.
- Introduce additional components or dependencies only when they provide clear value.

## Core Rule

**Do not introduce anything unnecessary.** Every computation, allocation, function call, database query, network request, dependency, and architectural component should have a clear purpose. Prioritize measurable performance improvements while preserving security, correctness, reliability, and maintainability.
