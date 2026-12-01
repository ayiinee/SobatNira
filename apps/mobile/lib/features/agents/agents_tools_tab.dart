import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';

typedef AgentTool = ({
  AgentMascot mascot,
  String title,
  String subtitle,
  String action,
  String? badge,
  VoidCallback onTap,
});

/// "Analisis Pintar": every analysis tool as a card, alternating white and green down the page.
class ToolsTab extends StatelessWidget {
  const ToolsTab({required this.tools, super.key});

  final List<AgentTool> tools;

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    return ListView.separated(
      key: const PageStorageKey('agents-tools'),
      padding: EdgeInsets.fromLTRB(inset, NiraSpace.xl, inset, 40),
      itemCount: tools.length,
      separatorBuilder: (_, _) => const SizedBox(height: 20),
      itemBuilder: (context, i) => _ToolCard(tool: tools[i], green: i.isOdd),
    );
  }
}

class _ToolCard extends StatefulWidget {
  const _ToolCard({required this.tool, required this.green});

  final AgentTool tool;
  final bool green;

  @override
  State<_ToolCard> createState() => _ToolCardState();
}

class _ToolCardState extends State<_ToolCard> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final tool = widget.tool;
    final green = widget.green;
    final ink = green ? Colors.white : niraGreen;
    final mascot = AnimatedSlide(
      offset: _pressed ? const Offset(0, -.04) : Offset.zero,
      duration: agentMotion(context, 160),
      curve: Curves.easeOutCubic,
      child: Image.asset(
        tool.mascot.path,
        width: 104,
        height: 112,
        fit: BoxFit.contain,
        excludeFromSemantics: true,
      ),
    );
    final copy = Expanded(
      child: Padding(
        padding: EdgeInsets.fromLTRB(green ? 20 : 4, 16, green ? 4 : 20, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Flexible(
                  child: Text(
                    tool.title,
                    style: niraText(
                      NiraType.title,
                      color: ink,
                      weight: FontWeight.w600,
                    ),
                  ),
                ),
                if (tool.badge case final badge?) ...[
                  const SizedBox(width: NiraSpace.sm),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: niraGold,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      badge,
                      style: agentLabel(
                        color: niraGreen,
                      ).copyWith(fontWeight: FontWeight.w600),
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 4),
            Text(
              tool.subtitle,
              style: niraText(
                NiraType.caption,
                color: green ? const Color(0xE6FFFFFF) : niraLeaf,
              ),
            ),
            const SizedBox(height: NiraSpace.md),
            Container(
              height: 36,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: green ? Colors.white : niraGreen,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                tool.action,
                style: niraText(
                  NiraType.body,
                  color: green ? niraGreen : Colors.white,
                  weight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
    return Semantics(
      button: true,
      label:
          '${tool.title}. ${tool.subtitle}${tool.badge == null ? '' : '. ${tool.badge}'}',
      excludeSemantics: true,
      child: GestureDetector(
        onTapDown: (_) => setState(() => _pressed = true),
        onTapCancel: () => setState(() => _pressed = false),
        onTapUp: (_) => setState(() => _pressed = false),
        onTap: tool.onTap,
        child: AnimatedScale(
          scale: _pressed ? .985 : 1,
          duration: agentMotion(context, 160),
          curve: Curves.easeOutCubic,
          child: Container(
            decoration: BoxDecoration(
              color: green ? niraGreen : Colors.white,
              borderRadius: BorderRadius.circular(16),
              border: green ? null : Border.all(color: agentHairline),
            ),
            child: Row(
              children: green
                  ? [
                      copy,
                      Padding(
                        padding: const EdgeInsets.only(right: 12),
                        child: mascot,
                      ),
                    ]
                  : [
                      Padding(
                        padding: const EdgeInsets.only(left: 12),
                        child: mascot,
                      ),
                      copy,
                    ],
            ),
          ),
        ),
      ),
    );
  }
}
