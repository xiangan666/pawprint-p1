package net.pawprint.p1;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Only keep recognized limits and effort names, never a provider's raw model record. */
final class AiModel {
    static final int MIN_CONTEXT = 512, MAX_CONTEXT = 8_388_608, MAX_OUTPUT = 1_048_576;
    // Decimal presets. Providers reporting exact binary limits keep those numbers
    // untouched unless the user explicitly picks another value.
    static final List<Integer> CONTEXT_STEPS = Collections.unmodifiableList(Arrays.asList(
            32_000, 64_000, 128_000, 200_000, 256_000, 1_000_000));
    static final List<Integer> OUTPUT_STEPS = Collections.unmodifiableList(Arrays.asList(
            8_000, 16_000, 32_000, 64_000, 128_000));

    static String displayTokens(String amount) {
        if (amount == null || !amount.matches("[1-9][0-9]{0,7}")) return amount;
        int n = Integer.parseInt(amount);
        if (n % 1_000_000 == 0) return n / 1_000_000 + "M";
        return n % 1000 == 0 ? n / 1000 + "K" : amount;
    }

    static String expandTokens(String amount) {
        if (amount == null || !amount.matches("[1-9][0-9]{0,4}[kKmM]")) return amount;
        return amount.substring(0, amount.length() - 1) + (amount.matches(".*[mM]") ? "000000" : "000");
    }
    private static final Pattern ID = Pattern.compile("[^\\p{Cntrl}\\p{Cf}\\p{Zl}\\p{Zp}]{1,256}");
    private static final List<String> MANUAL = Collections.unmodifiableList(
            Arrays.asList("none", "minimal", "low", "medium", "high", "xhigh", "max"));
    static final AiModel DEFAULT = new AiModel(0, 0, null, null, false, Collections.emptyList(), "", 0);

    // Zero/null/empty denotes an unknown limit, capability or default, not zero capacity.
    final int contextLimit, outputLimit, defaultBudget;
    final Boolean reasoning, vision;
    final boolean effortLevelsKnown;
    final List<String> efforts;
    final String defaultEffort;

    private AiModel(int context, int output, Boolean vision, Boolean reasoning, boolean known, List<String> efforts, String effort, int budget) {
        contextLimit = context;
        outputLimit = output;
        this.vision = vision;
        this.reasoning = reasoning;
        effortLevelsKnown = known;
        this.efforts = Collections.unmodifiableList(new ArrayList<>(efforts));
        defaultEffort = effort;
        defaultBudget = budget;
    }

    static boolean validId(String id) {
        return id != null && id.length() <= 256 && !id.trim().isEmpty() && ID.matcher(id).matches();
    }

    static Map<String, AiModel> parse(Map<?, ?> root, String key, AiRelay.Protocol protocol) throws AiRelay.Failure {
        Object rows = root.containsKey("data") ? root.get("data") : root.get("models");
        if (!(rows instanceof List) || root.get("error") != null)
            throw new AiRelay.Failure("模型列表格式无效，可手动填写模型 ID");
        Map<String, AiModel> result = new LinkedHashMap<>();
        for (Object row : (List<?>) rows) {
            Map<?, ?> fields = map(row);
            Object rawId = row instanceof String ? row : fields.get("id");
            if (!(rawId instanceof String)) continue;
            String id = ((String) rawId).trim();
            if (!validId(id) || id.contains(key) || result.containsKey(id)) continue;
            result.put(id, fields.isEmpty() ? DEFAULT : from(fields, protocol));
            if (result.size() > 2048) throw new AiRelay.Failure("模型列表过长，请手动填写模型 ID");
        }
        if (result.isEmpty()) throw new AiRelay.Failure("未获取到可用模型，请核对权限或手动填写模型 ID");
        return result;
    }

    // 只信输入能力声明，不从模型名、输出格式或推理能力猜测。明确拒绝优先。
    private static Boolean vision(List<Map<?, ?>> scopes) {
        Boolean supported = null;
        for (Map<?, ?> scope : scopes) {
            for (String key : new String[]{"vision", "supports_vision"}) {
                Object flag = scope.get(key);
                if (flag instanceof Map) flag = map(flag).get("supported");
                if (Boolean.FALSE.equals(flag)) return false;
                if (Boolean.TRUE.equals(flag)) supported = true;
            }
            Object input = scope.get("input_modalities");
            if (!(input instanceof List)) continue;
            List<?> types = (List<?>) input;
            if (types.contains("image")) supported = true;
            else if (types.size() == 1 && types.contains("text")) return false;
        }
        return supported;
    }

    private static AiModel from(Map<?, ?> model, AiRelay.Protocol protocol) {
        List<Map<?, ?>> scopes = Arrays.asList(model, map(model.get("metadata")), map(model.get("limits")),
                map(model.get("capabilities")), map(model.get("top_provider")), map(model.get("model_info")));
        List<Map<?, ?>> inputs = new ArrayList<>(scopes);
        inputs.add(map(model.get("architecture")));
        Boolean vision = vision(inputs);
        int context = number(scopes, MIN_CONTEXT, MAX_CONTEXT, "context_length", "context_window",
                "max_context_length", "context_tokens", "max_input_tokens");
        int output = number(scopes, 1, MAX_OUTPUT, "max_output_tokens", "max_completion_tokens", "max_tokens");
        // Use the selected protocol's own capability declaration before a generic fallback.
        String[] reasoning = {"reasoning", "supports_reasoning"}, thinking = {"thinking", "supports_thinking"};
        boolean messages = protocol == AiRelay.Protocol.MESSAGES;
        String[] names = messages ? thinking : reasoning;
        if (first(scopes, names) == null) names = messages ? reasoning : thinking;
        Object value = first(scopes, names);
        Map<?, ?> detail = map(value);
        Boolean supported = null;
        for (Map<?, ?> scope : scopes) {
            for (String name : names) {
                Object declaration = scope.get(name);
                Object flag = declaration instanceof Map ? map(declaration).get("supported") : declaration;
                if (Boolean.FALSE.equals(flag) || "false".equals(flag))
                    return new AiModel(context, output, vision, false, true, Collections.emptyList(), "", 0);
                if (Boolean.TRUE.equals(flag) || "true".equals(flag)) supported = true;
            }
        }

        List<String> choices = new ArrayList<>();
        String effort = "";
        boolean known = value instanceof List;
        if (known) addLevels(choices, value);
        for (Map<?, ?> source : scopes) {
            for (String name : new String[]{"reasoning_efforts", "supported_reasoning_efforts", "reasoning_effort_levels",
                    "supported_reasoning_effort_levels", "reasoning_levels", "reasoning_effort"}) {
                Object levels = source.get(name);
                known |= levels instanceof List;
                addLevels(choices, levels);
            }
        }
        for (String name : new String[]{"efforts", "levels", "supported_efforts", "supported_levels", "effort_levels", "effort"}) {
            Object levels = detail.get(name);
            known |= levels instanceof List;
            addLevels(choices, levels);
        }
        for (Object candidate : new Object[]{detail.get("default_effort"), detail.get("default"), detail.get("effort"),
                first(scopes, "default_reasoning_effort", "reasoning_effort"), value}) {
            String name = level(candidate);
            if (!name.isEmpty() && (!known || choices.contains(name))) { effort = name; break; }
        }
        int budget = number(Collections.singletonList(detail), 1024, MAX_OUTPUT - 1,
                "default_budget_tokens", "budget_tokens", "default_budget");
        if (budget == 0) budget = number(scopes, 1024, MAX_OUTPUT - 1, "thinking_budget", "reasoning_budget");
        if (!choices.isEmpty() || !effort.isEmpty() || budget > 0) supported = true;
        Object params = model.get("supported_parameters");
        if (params instanceof List && (messages ? ((List<?>) params).contains("thinking") || ((List<?>) params).contains("budget_tokens")
                : ((List<?>) params).contains("reasoning") || ((List<?>) params).contains("reasoning_effort"))) supported = true;
        return new AiModel(context, output, vision, supported, known, choices, effort, budget);
    }

    private static Map<?, ?> map(Object value) {
        return value instanceof Map ? (Map<?, ?>) value : Collections.emptyMap();
    }

    private static Object first(List<Map<?, ?>> sources, String... names) {
        for (Map<?, ?> source : sources) for (String name : names) {
            Object value = source.get(name);
            if (value != null) return value;
        }
        return null;
    }

    private static int number(List<Map<?, ?>> sources, int min, int max, String... names) {
        for (Map<?, ?> source : sources) for (String name : names) {
            Object raw = source.get(name);
            if (!(raw instanceof Integer || raw instanceof String)) continue;
            String digits = raw.toString();
            if (digits.length() > 8 || !digits.matches("[0-9]+")) continue;
            int n = Integer.parseInt(digits);
            if (n >= min && n <= max) return n;
        }
        return 0;
    }

    private static String level(Object raw) {
        if (!(raw instanceof String)) return "";
        String name = ((String) raw).trim().toLowerCase(Locale.ROOT);
        return MANUAL.contains(name) ? name : "";
    }

    private static void addLevels(List<String> target, Object values) {
        if (!(values instanceof List)) return;
        for (Object item : (List<?>) values) {
            String name = level(item instanceof Map ? map(item).get("effort") : item);
            if (!name.isEmpty() && !target.contains(name)) target.add(name);
        }
    }

    int context() { return contextLimit != 0 ? contextLimit : Math.max(128_000, outputLimit * 2); }

    int output() {
        // A provider may report the same maximum for both. Keep room for input in the initial form.
        if (outputLimit > 0 && outputLimit < context()) return outputLimit;
        return Math.min(4096, context() / 2);
    }

    List<String> options() {
        if (Boolean.FALSE.equals(reasoning)) return Collections.emptyList();
        return effortLevelsKnown ? efforts : MANUAL;
    }

    void validate(AiRelay.Protocol protocol, int context, int output, String effort, int budget) throws AiRelay.Failure {
        int maxContext = contextLimit == 0 ? MAX_CONTEXT : contextLimit;
        int maxOutput = outputLimit == 0 ? MAX_OUTPUT : outputLimit;
        int minOutput = protocol == AiRelay.Protocol.RESPONSES ? 16 : 1;
        if (context < MIN_CONTEXT || context > maxContext)
            throw new AiRelay.Failure("上下文范围为 " + MIN_CONTEXT + " 至 " + maxContext + " token");
        if (maxOutput < minOutput) throw new AiRelay.Failure("云端输出上限低于协议要求，请更换协议或模型");
        if (output < minOutput || output > maxOutput)
            throw new AiRelay.Failure("最大输出范围为 " + minOutput + " 至 " + maxOutput + " token");
        if (output >= context) throw new AiRelay.Failure("最大输出必须小于上下文，需为输入预留空间");
        if (effort == null || (!effort.isEmpty() && (protocol == AiRelay.Protocol.MESSAGES || !options().contains(effort))))
            throw new AiRelay.Failure("该协议或模型不支持此思考强度，请选自动");
        if (budget != 0 && (protocol != AiRelay.Protocol.MESSAGES || Boolean.FALSE.equals(reasoning)
                || budget < 1024 || budget >= output))
            throw new AiRelay.Failure("思考预算至少 1024 且小于最大输出，已包含于最大输出。仅用于支持思考的 Messages 模型，留空为自动");
    }

    void write(DataOutputStream out) throws IOException {
        out.writeInt(contextLimit);
        out.writeInt(outputLimit);
        out.writeByte(reasoning == null ? -1 : reasoning ? 1 : 0);
        out.writeByte(efforts.size());
        for (String name : efforts) out.writeUTF(name);
        out.writeUTF(defaultEffort);
        out.writeInt(defaultBudget);
        out.writeBoolean(effortLevelsKnown);
        if (vision != null) out.writeBoolean(vision);
    }

    static AiModel read(DataInputStream in, int version) throws IOException {
        int context = in.readInt(), output = in.readInt(), flag = in.readByte(), count = in.readUnsignedByte();
        if ((context != 0 && (context < MIN_CONTEXT || context > MAX_CONTEXT)) || output < 0 || output > MAX_OUTPUT
                || flag < -1 || flag > 1 || count > MANUAL.size()) throw new IOException();
        List<String> choices = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            String value = in.readUTF();
            if (!MANUAL.contains(value) || choices.contains(value)) throw new IOException();
            choices.add(value);
        }
        String effort = in.readUTF();
        int budget = in.readInt();
        int known = version >= 3 ? in.readUnsignedByte() : choices.isEmpty() && flag != 0 ? 0 : 1;
        int image = version >= 4 ? in.readUnsignedByte() : -1;
        if (image > 1) throw new IOException();
        if (known > 1 || (!choices.isEmpty() && known == 0) || !effort.equals(level(effort))
                || (!effort.isEmpty() && known == 1 && !choices.contains(effort))
                || (flag == 0 && (!choices.isEmpty() || !effort.isEmpty() || budget != 0))
                || (budget != 0 && (budget < 1024 || budget >= MAX_OUTPUT))) throw new IOException();
        return new AiModel(context, output, image < 0 ? null : Boolean.valueOf(image == 1),
                flag < 0 ? null : Boolean.valueOf(flag == 1), known == 1, choices, effort, budget);
    }

    boolean sameAs(AiModel other) {
        return contextLimit == other.contextLimit && outputLimit == other.outputLimit
                && java.util.Objects.equals(vision, other.vision)
                && java.util.Objects.equals(reasoning, other.reasoning) && effortLevelsKnown == other.effortLevelsKnown
                && efforts.equals(other.efforts)
                && defaultEffort.equals(other.defaultEffort) && defaultBudget == other.defaultBudget;
    }

    /** Editable native form values. Refresh only replaces untouched defaults for this exact model. */
    static final class Draft {
        final AiRelay.Protocol protocol;
        AiModel hints;
        String context, output, effort, budget, source;
        private boolean contextEdited, outputEdited, effortEdited, budgetEdited;

        Draft(AiRelay.Protocol protocol, AiModel hints) {
            this.protocol = protocol;
            refresh(hints);
            source = hints == DEFAULT ? "本地默认参数" : "本次云端元数据";
        }

        Draft(AiRelay.Config saved) {
            protocol = saved.protocol;
            hints = saved.hints;
            context = String.valueOf(saved.context);
            output = String.valueOf(saved.output);
            effort = saved.effort;
            budget = saved.budget == 0 ? "" : String.valueOf(saved.budget);
            source = "已保存设置与元数据";
            contextEdited = outputEdited = effortEdited = budgetEdited = true;
        }

        void refresh(AiModel next) {
            hints = next;
            source = "本次云端元数据";
            if (!contextEdited) context = String.valueOf(next.context());
            if (!outputEdited) output = String.valueOf(next.output());
            if (!effortEdited) effort = protocol == AiRelay.Protocol.MESSAGES ? "" : next.defaultEffort;
            if (!budgetEdited) {
                int amount = protocol == AiRelay.Protocol.MESSAGES && next.defaultBudget < positiveOrZero(output)
                        ? next.defaultBudget : 0;
                budget = amount == 0 ? "" : String.valueOf(amount);
            }
        }

        void context(String value) { context = expandTokens(value); contextEdited = true; }
        void output(String value) { output = expandTokens(value); outputEdited = true; }
        void effort(String value) { effort = value; effortEdited = true; }
        void budget(String value) { budget = value; budgetEdited = true; }

        void automatic() {
            effort("");
            budget("");
        }

        boolean invalidEffort() { return !effort.isEmpty() && !hints.options().contains(effort); }

        String issue() {
            try { validate(); return ""; }
            catch (AiRelay.Failure invalid) { return invalid.getMessage(); }
        }

        void validate() throws AiRelay.Failure {
            hints.validate(protocol, contextTokens(), outputTokens(), effort, budgetTokens());
        }

        int contextTokens() throws AiRelay.Failure { return positive(context, "上下文"); }
        int outputTokens() throws AiRelay.Failure { return positive(output, "最大输出"); }
        int budgetTokens() throws AiRelay.Failure { return budget.isEmpty() ? 0 : positive(budget, "思考预算"); }

        boolean selectable(boolean isOutput, int value) {
            if (!isOutput) return CONTEXT_STEPS.contains(value) && (hints.contextLimit == 0 || value <= hints.contextLimit);
            int window = positiveOrZero(context);
            return OUTPUT_STEPS.contains(value) && (hints.outputLimit == 0 || value <= hints.outputLimit)
                    && (window == 0 || value < window) && value > positiveOrZero(budget);
        }

        int budgetPreset(int level) {
            int limit = positiveOrZero(output);
            if (protocol != AiRelay.Protocol.MESSAGES || Boolean.FALSE.equals(hints.reasoning) || limit <= 1024
                    || level < 0 || level > 2) return 0;
            int high = Math.min(8192, Math.max(1024, 3 * limit / 4));
            return level == 0 ? 1024 : level == 1 ? 1024 + (high - 1024) / 2 : high;
        }

        private static int positiveOrZero(String value) {
            if (value == null || value.length() > 8 || !value.matches("[0-9]+")) return 0;
            return Integer.parseInt(value);
        }

        private static int positive(String value, String name) throws AiRelay.Failure {
            int amount = positiveOrZero(value);
            if (amount == 0) throw new AiRelay.Failure(name + "需为正整数");
            return amount;
        }
    }

    /** Session drafts are isolated by normalized endpoint, protocol and model ID. No credentials are retained here. */
    static final class Drafts {
        private final String endpoint, model;
        private final AiRelay.Protocol protocol;
        private final Draft restored;
        private final Map<String, Draft> values = new LinkedHashMap<>();

        Drafts(AiRelay.Config saved) {
            endpoint = saved == null ? "" : saved.endpoint;
            model = saved == null ? "" : saved.model;
            protocol = saved == null ? null : saved.protocol;
            restored = saved == null ? null : new Draft(saved);
        }

        Draft select(String endpoint, AiRelay.Protocol protocol, String model, AiModel cloud) {
            String identity = protocol.name() + "\n" + endpoint + "\n" + model;
            Draft draft = values.get(identity);
            if (draft == null) {
                boolean restore = restored != null && this.protocol == protocol && this.endpoint.equals(endpoint)
                        && this.model.equals(model);
                draft = restore ? restored : new Draft(protocol, cloud == null ? DEFAULT : cloud);
                // Bound the number of partial IDs created while typing in the native field.
                if (values.size() >= 128) values.remove(values.keySet().iterator().next());
                values.put(identity, draft);
            }
            if (cloud != null) draft.refresh(cloud);
            return draft;
        }
    }
}
