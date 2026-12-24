-- Expose PoB's processed positions, including generated cluster nodes and tattoos.
-- PoB 0.26's cache parses this 1.0 bow implicit as +50 projectiles.
-- Reuse its supported Surpassing parser, preserving the explicit bow-attack restriction.
if IS_POE2 then
    do
        local originalParseMod = modLib.parseMod
        modLib.parseMod = function(line, ...)
            local chance = type(line) == "string" and line:lower():match("^bow attacks have %+(%d+)%% surpassing chance to fire an additional projectile$")
            if chance then
                local mods, extra = originalParseMod("+" .. chance .. "% Surpassing chance to fire an additional Projectile", ...)
                if mods and (not extra or extra == "") then
                    local restricted = copyTable(mods)
                    for _, modifier in ipairs(restricted) do
                        modifier.flags = bit.bor(modifier.flags or 0, ModFlag.Attack, ModFlag.Bow)
                    end
                    return restricted, extra
                end
            end
            return originalParseMod(line, ...)
        end
    end
end
M.poehub_import_character = function(p)
    local character = cmpUtil.characterData(p)
    local uniqueBases = {}
    for _, list in pairs(data.uniques or {}) do
        for _, raw in ipairs(list) do
            local title, base = raw:gsub("\r", ""):match("^%s*([^\n]+)\n([^\n]+)")
            if title and base then uniqueBases[title] = base end
        end
    end
    for _, collection in ipairs({ character.equipment, character.jewels }) do
        for _, item in ipairs(collection) do
            -- Dictionary descriptions can contain display line breaks. Join only
            -- when the native parser recognises the complete modifier, never
            -- combine independently unsupported effects into a guessed formula.
            for _, field in ipairs({"implicitMods", "explicitMods", "craftedMods", "enchantMods", "runeMods"}) do
                for i, line in ipairs(item[field] or {}) do
                    if type(line) == "string" and line:find("\n", 1, true) then
                        local joined = line:gsub("%s*\n%s*", " ")
                        local list, extra = modLib.parseMod(joined, true)
                        if list and not extra then item[field][i] = joined end
                    end
                end
            end
            if not (data.getItemBase and data.getItemBase(item.typeLine) or data.itemBases[item.typeLine]) and item.frameType == 3 and uniqueBases[item.name] then
                item.typeLine = uniqueBases[item.name]
                item.baseType = item.typeLine
            end
            if not (data.getItemBase and data.getItemBase(item.typeLine) or data.itemBases[item.typeLine]) then error("Unrecognised item base: " .. tostring(item.typeLine), 0) end
        end
    end
    main:SetMode("BUILD", false, character.name or "Imported character")
    frame()
    build = main.modes["BUILD"]
    ensureBuild()
    -- WeGame omits a tree version. Keep historical allocations on the matching
    -- installed tree instead of interpreting removed IDs as unrelated 1.0 nodes.
    local version, best, scores = latestTreeVersion, -1, {}
    for n = #treeVersionList, 1, -1 do
        local candidate = treeVersionList[n]
        if best == #(character.passives.hashes or {}) then break end
        if treeVersions[candidate] then
            local tree, matched = main:LoadTree(candidate), 0
            for _, id in ipairs(character.passives.hashes or {}) do
                if tree.nodes[tonumber(id)] then matched = matched + 1 end
            end
            scores[candidate] = matched
            if matched > best then version, best = candidate, matched end
        end
    end
    if best < #(character.passives.hashes or {}) then error("分享数据含有当前版本无法识别的天赋节点，请更新数据后重试", 0) end
    if version ~= build.spec.treeVersion then
        local spec = new("PassiveSpec"):PassiveSpec(build, version)
        table.insert(build.treeTab.specList, spec)
        build.treeTab:SetActiveSpec(#build.treeTab.specList)
    end
    character.treeVersion = version
    cmpUtil.importCharacterParts(character, { deleteJewels = true }, { deleteEquipment = true, deleteSkills = true, ignoreWeaponSwap = false })
    cmpUtil.linkCharacter(character, p)
    refresh()
    -- WeGame item-granted entries have no gem id/inventory position. The native
    -- importer initially treats them as socketed gems; reconcile only those
    -- explicit API entries with a unique actual item grant. This preserves the
    -- imported supports and uses the grant's real skill variant and level.
    local providedNames = {}
    for _, skill in ipairs(character.skills or {}) do
        if skill.id == nil and skill.inventoryId == nil then providedNames[skill.typeLine] = true end
    end
    local groups = build.skillsTab.socketGroupList
    local mainGroup, calcsGroup = groups[build.mainSocketGroup], groups[build.calcsTab.input.skill_number]
    local remove = {}
    for _, group in ipairs(groups) do
        local gem = group.gemList[1]
        local effect = gem and (gem.grantedEffect or gem.gemData and gem.gemData.grantedEffect)
        if not group.source and effect and providedNames[effect.name] then
            local target, matches = nil, 0
            for _, candidate in ipairs(groups) do
                local first = candidate.gemList[1]
                local grant = first and (first.grantedEffect or first.gemData and first.gemData.grantedEffect)
                if candidate.sourceItem and grant and grant.name == effect.name and not remove[candidate] then
                    target, matches = candidate, matches + 1
                end
            end
            if matches == 1 then
                group.source, group.slot, group.sourceItem = target.source, target.slot, target.sourceItem
                group.gemList[1] = copyTable(target.gemList[1], true)
                remove[target] = true
                if mainGroup == target then mainGroup = group end
                if calcsGroup == target then calcsGroup = group end
                if build.skillsTab.displayGroup == target then build.skillsTab.displayGroup = group end
                build.skillsTab:ProcessSocketGroup(group)
            end
        end
    end
    for i = #groups, 1, -1 do if remove[groups[i]] then table.remove(groups, i) end end
    for i, group in ipairs(groups) do
        if group == mainGroup then build.mainSocketGroup = i end
        if group == calcsGroup then build.calcsTab.input.skill_number = i end
    end
    -- WeGame shares groups, but omits the main group and its active sub-skill.
    local bestGroup, bestActive, bestDps = build.mainSocketGroup, nil, 0
    for i, group in ipairs(groups) do
        if group.enabled ~= false and group.slotEnabled ~= false then
            local previous = group.mainActiveSkill or 1
            for _, skill in ipairs(groupSkills(group)) do
                calcsSelection.setMainSocketGroup(i)
                calcsSelection.setMainActiveSkill(group, skill.index)
                refresh()
                local output = build.calcsTab.mainOutput
                local dps = output and tonumber(output.CombinedDPS) or 0
                if dps > bestDps then bestGroup, bestActive, bestDps = i, skill.index, dps end
            end
            calcsSelection.setMainActiveSkill(group, previous)
        end
    end
    calcsSelection.setMainSocketGroup(bestGroup)
    if bestActive then calcsSelection.setMainActiveSkill(groups[bestGroup], bestActive) end
    refresh()
    local result = M.get_build()
    result.sourceTreeMatches = scores
    return result
end

-- Variant captions are UI labels, not modifiers. Do not report them as lost
-- damage; real unsupported effect lines remain visible in the audit.
M._nc.nodeLines = function(node)
    local out
    for i, line in ipairs(node.sd or {}) do
        local mod = node.mods and node.mods[i]
        if mod and not mod.isVariantName and line ~= " " and (mod.extra or not mod.list) then
            out = out or {}
            out[#out + 1] = line
        end
    end
    return out
end

M.poehub_tree_layout = function()
    ensureBuild()
    local nodes = array({})
    for id, node in pairs(build.spec.nodes) do
        if node.x and node.y and not nodeUtil.variantHidden(build.spec, node) then
            local links = array({})
            for _, other in ipairs(node.linked or {}) do links[#links + 1] = other.id end
            local group = node.group
            nodes[#nodes + 1] = {
                id = id, x = node.x, y = node.y, name = node.dn or "",
                stats = strArray(node.sd), type = node.type,
                icon = opt((node.masteryEffects and (node.alloc and node.activeIcon or node.inactiveIcon)) or node.icon),
                effectIcon = opt((node.alloc or node.type == "OnlyImage") and node.activeEffectImage),
                allocated = node.alloc == true, links = links,
                ascendancy = opt(node.ascendancyName),
                groupX = type(group) == "table" and group.x or null,
                groupY = type(group) == "table" and group.y or null,
                orbit = opt(node.o or node.orbit),
            }
        end
    end
    local spec = build.spec
    local centerArt
    if IS_POE2 and spec.curClass and spec.curClass.background then
        local base = spec.curClass.background
        local ascendancy = spec.curAscendClass
        local art = ascendancy and ascendancy.background or base
        centerArt = {
            image = art.image, x = base.x * spec.tree.scaleImage, y = base.y * spec.tree.scaleImage,
            width = base.width * 2, height = base.height * 2,
        }
    end
    return { nodes = nodes, startNodeId = opt(spec.curClass and spec.curClass.startNodeId), ascendancy = opt(spec.curAscendClassName), secondaryAscendancy = opt(spec.curSecondaryAscendClassName), centerArt = opt(centerArt) }
end

M.poehub_tree_click = function(p)
    ensureBuild()
    local node = requireNode(p)
    if node.type == "ClassStart" or node.type == "AscendClassStart" then error("Class changes are not supported in a character preview", 0) end
    if node.alloc then p.attribute = nil end
    return M.tree_click(p)
end

M.poehub_tree_art = function()
    ensureBuild()
    local sprites = build.spec.tree.skillSprites or build.spec.tree.sprites or {}
    local extra = {}
    if not IS_POE2 then
        for category, sheets in pairs(require("TreeData.legion.tree-legion")) do
            if category ~= "treeAssets" then extra[category] = sheets[#sheets] end
        end
    end
    return { sprites = sprites, extra = extra }
end

M.poehub_set_weapon_set = function(p)
	ensureBuild()
	local itemsTab = build.itemsTab
	local from, to = itemUtil.weaponSet(itemsTab.activeItemSet), tonumber(p and p.set) or 1
	if to < 1 or to > (IS_POE2 and itemsTab:GetWeaponSetCount() or 2) or to % 1 ~= 0 then error("Invalid weapon set", 0) end
	if from == to then
		return M.list_slots()
	end
	itemUtil.setWeaponSet(itemsTab.activeItemSet, to)
	itemsTab:AddUndoState()
	local mainSocketGroup = build.skillsTab.socketGroupList[build.mainSocketGroup]
	if mainSocketGroup and mainSocketGroup.slot and itemsTab.slots[mainSocketGroup.slot] and itemsTab.slots[mainSocketGroup.slot].weaponSet == from then
		for index, socketGroup in ipairs(build.skillsTab.socketGroupList) do
			if socketGroup.slot and itemsTab.slots[socketGroup.slot] and itemsTab.slots[socketGroup.slot].weaponSet == to then
				calcsSelection.setMainSocketGroup(index)
				break
			end
		end
	end
	refresh()
	return M.list_slots()
end

M.poehub_list_slots = function()
    local result = M.list_slots()
    result.weaponSet = itemUtil.weaponSet(build.itemsTab.activeItemSet)
    result.weaponSetCount = IS_POE2 and build.itemsTab:GetWeaponSetCount() or 2
    return result
end

-- Label the native results so the UI can distinguish a hit from a sustained rate.
do
    local getStats = M.get_stats
    M.get_stats = function(p)
        local result = getStats(p)
        if p and p.fields then return result end
        local main = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.mainSkill
        if not main then return result end
        local stats = result.stats
        stats.SelectedSkillName = gemUtil.skillDisplayName(main)
        if IS_POE2 and main.skillTypes[SkillType.Triggered] and stats.SkillTriggerRate == nil
            and (stats.HitSpeed or stats.Speed or 0) == 0 and (stats.AverageHit or 0) > 0 then
            stats.TriggerRateUnavailable = true
        end
        return result
    end
end

M.poehub_tree_state = function()
    local result = M.get_tree_state()
    if IS_POE2 then
        local used, asc, secondary, sockets, ws1, ws2, ws3 = build.spec:CountAllocNodes()
        ws3 = ws3 or 0
        result.passivePointsSpent = used - ws1 - ws2 - ws3 + math.max(ws1, ws2, ws3)
        result.mainTreePointsUsed = used - ws1 - ws2 - ws3
        result.weaponSet3PointsUsed = ws3
    end
    return result
end

-- Import through PoB's official API-item importer, then run the full build calc.
-- Saving/restoring the entire build also covers runes, granted skills and two-handed items.
M.poehub_trade_item = function(p)
    ensureBuild()
    if (type(p.item) ~= "table" and type(p.text) ~= "string") or not build.itemsTab.slots[p.slot] then error("无效装备或部位", 0) end
    local function bestSlot(candidate)
        local chosen, score
        for _, info in ipairs(M.list_slots().slots) do
            if info.shown and not info.inactive and build.itemsTab:IsItemValidForSlot(candidate, info.slot) then
                local rank = (info.slot == p.slot and 20 or 0) + (info.itemId == 0 and 10 or 0)
                if not score or rank > score then chosen, score = info.slot, rank end
            end
        end
        if not chosen then error("此物品没有可用的装备位；珠宝需要先分配对应插槽", 0) end
        return chosen
    end
    -- The raw text importer validates its target before it creates an item.
    if p.autoSlot and not p.item then
        local parsed = new("Item"):Item(p.text)
        if not parsed.base then error("PoB 未识别此底材，请检查物品文本", 0) end
        p.slot = bestSlot(parsed)
    end
    local saved, title = build:SaveDB("trade-preview"), build.buildName
    local before = M.get_stats().stats
    local held = build.itemsTab.items[build.itemsTab.slots[p.slot].selItemId]
    local replaces = held and held.name or null
    local ok, result = pcall(function()
        local input = p.item and copyTable(p.item)
        if input and input.frameType == 3 and not (data.getItemBase and data.getItemBase(input.typeLine) or data.itemBases[input.typeLine]) then
            for _, list in pairs(data.uniques or {}) do
                for _, raw in ipairs(list) do
                    local title, base = raw:gsub("\r", ""):match("^%s*([^\n]+)\n([^\n]+)")
                    if title == input.name and base then input.typeLine = base; input.baseType = base end
                end
            end
        end
        if input and IS_POE2 then
            input.explicitMods = input.explicitMods or {}
            for field, flag in pairs({ craftedMods = "crafted", fracturedMods = "fractured", desecratedMods = "desecrated", mutatedMods = "mutated", scourgeMods = "scourge" }) do
                for _, line in ipairs(input[field] or {}) do
                    input.explicitMods[#input.explicitMods + 1] = { description = line, flags = { [flag] = true } }
                end
            end
        end
        if input and not IS_POE2 and input.socketedItems then
            local jewels = {}
            for _, socketed in ipairs(input.socketedItems) do
                if socketed.frameType ~= 4 then jewels[#jewels + 1] = socketed end
            end
            input.socketedItems = jewels
        end
        if input then build.importTab:ImportItem(input, p.slot)
        else M.equip_item_raw({ text = p.text, slot = p.slot }) end
        local candidate = build.itemsTab.items[build.itemsTab.slots[p.slot].selItemId]
        if not candidate or not candidate.base or (input and candidate.uniqueID ~= input.id) then error("PoB 暂未识别此装备底材，无法提供可靠试算；原构筑未改变", 0) end
        if p.autoSlot and input then
            -- The importer's temporary slot is restored before native slot matching.
            build.itemsTab.slots[p.slot]:SetSelItemId(held and held.id or 0)
            local chosen = bestSlot(candidate)
            p.slot = chosen
            held = build.itemsTab.items[build.itemsTab.slots[chosen].selItemId]
            replaces = held and held.name or null
            M.equip_item({ itemId = candidate.id, slot = chosen, strict = true })
        end
        if not build.itemsTab:IsItemValidForSlot(candidate, p.slot) then
            local slots = { Helmet = "头盔", ["Body Armour"] = "胸甲", Gloves = "手套", Boots = "鞋子",
                Amulet = "项链", Ring = "戒指", Belt = "腰带", Quiver = "副手（主手需装备弓）",
                Shield = "副手", Charm = "咒符", Flask = "药剂", Jewel = "天赋树中已分配的珠宝插槽" }
            local target = slots[candidate.type] or (candidate.base.tags and candidate.base.tags.twohand and "主手")
            if target then error("部位不符，请将这件装备拖到" .. target .. "位置", 0) end
            error("该部位无法穿戴此物品，请点击「预览替换」自动匹配可用部位", 0)
        end
        refresh()
        local after, delta = M.get_stats().stats, {}
        for key, value in pairs(before) do
            if type(value) == "number" and type(after[key]) == "number" and math.abs(after[key] - value) > 1e-6 then
                delta[key] = { from = value, to = after[key] }
            end
        end
        local short, req = {}, candidate.requirements or {}
        local level = tonumber(req.level) or 0
        if level > build.characterLevel then
            short[#short + 1] = string.format("角色当前 %d 级，需要 %d 级，还差 %d 级。请先提升角色等级。", build.characterLevel, level, level - build.characterLevel)
        end
        local function checkAttribute(name, stat, required)
            local need = tonumber(required) or 0
            local available = tonumber(after[stat]) or 0
            if need <= available then return end
            local current = tonumber(before[stat]) or 0
            local changed = current ~= available and ("，换装后 " .. available) or ""
            short[#short + 1] = string.format("%s当前 %d%s，需要 %d，还差 %d。", name, current, changed, need, need - available)
        end
        checkAttribute("力量", "Str", req.str)
        checkAttribute("敏捷", "Dex", req.dex)
        checkAttribute("智慧", "Int", req.int)
        if #short > (level > build.characterLevel and 1 or 0) then
            short[#short] = short[#short] .. "可通过天赋点或其他装备补足属性。"
        end
        return { slot = p.slot, item = candidate.name, replaces = replaces, before = before, after = after, delta = delta,
            requirementsShort = strArray(short), notCounted = strArray(M._nc.itemLines(candidate)) }
    end)
    if not p.apply or not ok then M.load_build_xml({ xml = saved, name = title }) end
    if not ok then error(result, 0) end
    return result
end

-- Called only on the isolated calculation worker; never changes the live selection.
M.poehub_skill_dps = function()
    ensureBuild()
    local selected, selectedInput = build.mainSocketGroup, build.calcsTab.input.skill_number
    local rows = array({})
    for index, group in ipairs(build.skillsTab.socketGroupList) do
        local ok, output = pcall(function()
            -- Both fields must move: the calcs tab follows mainSocketGroup only
            -- while its own selection still points at it.
            build.mainSocketGroup = index
            build.calcsTab.input.skill_number = index
            refresh()
            return M.get_stats().stats
        end)
        local hitOnly = ok and output.TriggerRateUnavailable == true
        rows[#rows + 1] = { index = index,
            dps = ok and not hitOnly and tonumber(output.CombinedDPS) or null,
            averageHit = hitOnly and tonumber(output.AverageHit) or null,
            error = not ok and tostring(output) or nil }
    end
    if selected then build.mainSocketGroup = selected end
    build.calcsTab.input.skill_number = selectedInput or selected or 1
    pcall(refresh)
    return { groups = rows }
end

-- Bounded roll editing. Imported affixes only unlock when their present tier is unambiguous.
do
    local sections = { implicit = "implicitModLines", explicit = "explicitModLines", enchant = "enchantModLines" }
    local function clean(text) return tostring(text):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", ""):gsub("%s", ""):lower() end
    local function numbers(text)
        local out = {}
        for n in tostring(text):gmatch("[+-]?%d+%.?%d*") do out[#out+1] = tonumber(n) end
        return out
    end
    local function shape(text) return clean(text):gsub("[+-]?%d+%.?%d*", "#") end
    local function resolve(item, section, line)
        if line.rune or line.extra or (item.crafted and section == "explicit" and not line.custom and not line.crafted) then return nil end
        local current = itemLib.applyRange(line.line, line.range or 0.5)
        local wanted, candidates, signatures = numbers(current), {}, {}
        if #wanted == 0 then return nil end
        local function consider(template)
            if type(template) ~= "string" or not template:match("%(%-?[%d%.]+%-%-?[%d%.]+%)") then return end
            local lowText, highText = itemLib.applyRange(template, 0), itemLib.applyRange(template, 1)
            if shape(lowText) ~= shape(current) then return end
            local low, high = numbers(lowText), numbers(highText)
            if #low ~= #wanted or #high ~= #wanted then return end
            for i, value in ipairs(wanted) do
                if value < math.min(low[i], high[i])-0.00001 or value > math.max(low[i], high[i])+0.00001 then return end
            end
            local signature = clean(lowText) .. "/" .. clean(highText)
            if not signatures[signature] then signatures[signature] = true; candidates[#candidates+1] = template end
        end
        -- Existing ranges are authoritative; never broaden them to another tier.
        if line.line:match("%(%-?[%d%.]+%-%-?[%d%.]+%)") then consider(line.line)
        elseif item.rarity == "UNIQUE" then
            for _, list in pairs(data.uniques or {}) do
                for _, raw in ipairs(list) do
                    local title = raw:gsub("\r", ""):match("^%s*([^\n]+)")
                    if title == item.title or title == item.name then
                        local source = new("Item"):Item(raw)
                        if source.baseName == item.baseName then
                            for _, sourceLine in ipairs(source[sections[section]] or {}) do consider(sourceLine.line) end
                        end
                    end
                end
            end
        elseif section == "explicit" then
            for _, mod in pairs(item.affixes or {}) do
                -- Multi-line hybrid affixes cannot be inferred from a single imported line.
                if #mod == 1 and (mod.level or 0) <= (item.itemLevel or 1) and item:GetModSpawnWeight(mod) > 0 then consider(mod[1]) end
            end
        end
        if #candidates ~= 1 then return nil end
        local template, options, seen, selected = candidates[1], array({}), {}, nil
        for step = 0, 1000 do
            local fraction = step/1000
            local text = itemLib.applyRange(template, fraction)
            if not seen[text] then
                seen[text] = true
                options[#options+1] = { text = text, range = fraction, numbers = numbers(text) }
                if clean(text) == clean(current) then selected = #options end
            end
        end
        if not selected or #options < 2 then return nil end
        return { template = template, options = options, selected = selected, current = current }
    end
    M.poehub_item_rolls = function(p)
        local item, rows = itemUtil.requireItem(p), array({})
        for _, section in ipairs({"implicit","explicit","enchant"}) do
            for index, line in ipairs(item[sections[section]] or {}) do
                local resolved = resolve(item, section, line)
                rows[#rows+1] = { section = section, index = index,
                    text = itemLib.applyRange(line.line, line.range or 0.5),
                    options = resolved and resolved.options or array({}), selected = resolved and resolved.selected or null,
                    reason = not resolved and "固定值、复合词条或无法唯一确认当前阶级范围" or nil }
            end
        end
        return { itemId = item.id, modifiers = rows }
    end
    M.poehub_edit_roll = function(p)
        local item = itemUtil.requireItem(p)
        local list = sections[p.section] and item[sections[p.section]]
        local line = list and list[tonumber(p.index)]
        if not line then error("词条已变化，请重新打开编辑", 0) end
        local resolved = resolve(item, p.section, line)
        local option = resolved and resolved.options[tonumber(p.option)]
        if not option then error("数值不在此装备已确认的词条范围内", 0) end
        line.line, line.range = resolved.template, option.range
        itemUtil.commitItemEdit(item)
        return { itemId = item.id }
    end
end
M.poehub_equip_owned = function(p)
    local item = itemUtil.requireItem(p)
    local chosen, score
    for _, slot in ipairs(M.list_slots().slots) do
        if slot.shown and not slot.inactive and build.itemsTab:IsItemValidForSlot(item, slot.slot) then
            local rank = (slot.itemId == 0 and 10 or 0) + (slot.slot == item:GetPrimarySlot() and 1 or 0)
            if not score or rank > score then chosen, score = slot.slot, rank end
        end
    end
    if not chosen then error("此装备暂无可用槽位，珠宝需先分配插槽", 0) end
    M.equip_item({ itemId = item.id, slot = chosen, strict = true })
    return { slot = chosen }
end

M.poehub_skill_rules = function(p)
    ensureBuild()
    local env = build.calcsTab.mainEnv
    local used = 0
    for _, group in ipairs(build.skillsTab.socketGroupList) do
        if group.enabled and not group.source and not group.sourceItem and not group.sourceNode then
            for _, gem in ipairs(group.gemList or {}) do
                local effect = gem.grantedEffect or gem.gemData and gem.gemData.grantedEffect
                if gem.enabled and effect and not effect.support and not gem.fromItem and not gem.fromTree and not effect.fromItem and not effect.fromTree then
                    used = used + 1
                    break
                end
            end
        end
    end
    local maximum = IS_POE2 and env.modDB:Sum("BASE", nil, "SkillSlots") or 24
    local group = p and tonumber(p.groupIndex) and build.skillsTab.socketGroupList[tonumber(p.groupIndex)]
    local supports = 0
    for _, gem in ipairs(group and group.gemList or {}) do
        if gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.support then supports = supports + 1 end
    end
    return { used = used, maximum = maximum, supports = supports, maxSupports = 5 }
end
M.poehub_validate_skill_add = function(p)
    ensureBuild()
    local found
    for _, gem in pairs(data.gems) do if gem.name == p.name then found = gem; break end end
    if not found or not found.grantedEffect then error("请选择有效的技能宝石", 0) end
    local support = found.grantedEffect.support == true
    local index = tonumber(p.groupIndex) or 0
    local group = build.skillsTab.socketGroupList[index]
    local rules = M.poehub_skill_rules({ groupIndex = index })
    if index == 0 then
        if support then error("辅助宝石必须添加到已有主技能组合", 0) end
        if rules.used >= rules.maximum then error("主技能槽位已满，请先移除一个组合", 0) end
    else
        if not group then error("技能组合不存在", 0) end
        if not support then error("主技能必须新建独立组合，不能作为其他技能的辅助宝石", 0) end
        if rules.supports >= rules.maxSupports or #group.gemList >= 6 then error("辅助槽位已满，每组最多容纳 5 个辅助宝石", 0) end
        for _, gem in ipairs(group.gemList) do
            if gem.gemData and gem.gemData.name == found.name then error("同一组合不能重复添加相同宝石", 0) end
        end
        local valid = M.list_valid_supports({ groupIndex = index, limit = 0 })
        local fits = false
        for _, gem in ipairs(valid.supports) do if gem.name == found.name then fits = true; break end end
        if not fits then error("此辅助不适用于当前技能，或当前等级不满足要求", 0) end
    end
    return { support = support }
end

M.poehub_remove_gem = function(p)
    ensureBuild()
    local groupIndex, gemIndex = tonumber(p and p.groupIndex), tonumber(p and p.gemIndex)
    local group = requireGroup(groupIndex)
    if group.source or group.sourceItem or group.sourceNode then
        error("此技能组合由装备或天赋提供，不能在这里移除技能", 0)
    end
    local gem = group.gemList[gemIndex or -1]
    if not gem then error("unknown gem index", 0) end
    if gem.fromItem or gem.fromTree or gemUtil.isGenerated(group, gemIndex) then
        error("这个技能来自装备或天赋，请更换对应装备或取消天赋", 0)
    end
    if #group.gemList <= 1 then
        M.remove_socket_group({ index = groupIndex })
        return { removedGroup = true }
    end
    M.remove_gem({ groupIndex = groupIndex, gemIndex = gemIndex })
    return { removedGroup = false }
end

M.poehub_replace_gem = function(p)
    ensureBuild()
    local groupIndex, gemIndex = tonumber(p and p.groupIndex), tonumber(p and p.gemIndex)
    local group = requireGroup(groupIndex)
    if group.source or group.sourceItem or group.sourceNode then
        error("此技能组合由装备或天赋提供，不能在这里替换技能", 0)
    end
    local gem = group.gemList[gemIndex or -1]
    if not gem then error("unknown gem index", 0) end
    if gem.fromItem or gem.fromTree or gemUtil.isGenerated(group, gemIndex) then
        error("这个技能来自装备或天赋，请更换对应装备或取消天赋", 0)
    end
    local found, foundId
    if p.gemId ~= nil and p.gemId ~= null and p.gemId ~= "" then
        foundId = tostring(p.gemId)
        found = data.gems[foundId]
    elseif p.name ~= nil and p.name ~= null and p.name ~= "" then
        for id, gemData in pairs(data.gems) do
            if gemData.name == p.name then found, foundId = gemData, id; break end
        end
    end
    if not found or not found.grantedEffect then error("请选择有效的技能宝石", 0) end
    local oldGe = gem.gemData and gem.gemData.grantedEffect
    local oldSupport = oldGe and oldGe.support == true
    local newSupport = found.grantedEffect.support == true
    local oldId = gem.gemData and gem.gemData.id
    if oldId == foundId or (not oldId and gem.nameSpec == (found.name or "")) then
        return { groupIndex = groupIndex, gemIndex = gemIndex }
    end
    if oldSupport ~= newSupport then
        error(oldSupport and "这里只能替换为另一个辅助宝石" or "这里只能替换为另一个主动技能宝石", 0)
    end
    if newSupport then
        for i, other in ipairs(group.gemList) do
            if i ~= gemIndex and other.gemData and other.gemData.id == foundId then
                error("同一组合不能重复添加相同宝石", 0)
            end
        end
        local valid = M.list_valid_supports({ groupIndex = groupIndex, limit = 0 })
        local fits = false
        for _, row in ipairs(valid.supports) do if row.gemId == foundId then fits = true; break end end
        if not fits then error("此辅助不适用于当前技能，或当前等级不满足要求", 0) end
    end
    local usable = gemUtil.usableGemLevel(found, build.characterLevel or 1)
    local level = math.max(1, math.min(tonumber(gem.level) or usable, usable))
    local quality = math.min(math.max(tonumber(gem.quality) or 0, 0), 20)
    -- Use the bridge's native gem edit, validation and rollback path.
    M.set_gem({ groupIndex = groupIndex, gemIndex = gemIndex, gemId = foundId,
        nameSpec = found.name, level = level, quality = quality, enabled = true, strict = true })
    if not newSupport then
        local selected = 1
        for index, active in ipairs(group.displaySkillList or {}) do
            if active.activeEffect and active.activeEffect.srcInstance == gem then
                selected = index
                break
            end
        end
        group.mainActiveSkill = selected
        group.mainActiveSkillCalcs = selected
    end
    build.mainSocketGroup = groupIndex
    build.calcsTab.input.skill_number = groupIndex
    refresh()
    return { groupIndex = groupIndex, gemIndex = gemIndex }
end
